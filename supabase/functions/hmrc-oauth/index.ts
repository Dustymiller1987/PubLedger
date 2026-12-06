const authorizeEndpoint = "https://test-www.tax.service.gov.uk/oauth/authorize";
const tokenEndpoint = "https://test-api.service.hmrc.gov.uk/oauth/token";
const allowedServiceAreas = ["vat", "paye"] as const;
type ServiceArea = (typeof allowedServiceAreas)[number];

interface FunctionConfig {
  supabaseUrl: string;
  anonKey: string;
  serviceRoleKey: string;
  appOrigin: string;
  returnUrl: URL;
  hmrcClientId: string;
  hmrcClientSecret: string;
  redirectUri: string;
  encryptionKey: Uint8Array;
  encryptionKeyVersion: string;
}

interface OAuthStateRow {
  pub_id: string;
  user_id: string;
  service_area: ServiceArea;
  pkce_verifier: string;
}

interface HmrcTokenResponse {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
  scope: string;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

Deno.serve(async (request) => {
  try {
    const config = readConfig();
    if (request.method === "OPTIONS") {
      return corsPreflight(request, config);
    }
    if (request.method === "POST") {
      return await startAuthorization(request, config);
    }
    if (request.method === "GET") {
      return await completeAuthorization(request, config);
    }
    return jsonResponse(request, config, 405, { error: "Method not allowed." });
  } catch (error) {
    if (error instanceof HttpError) {
      return new Response(JSON.stringify({ error: error.message }), {
        status: error.status,
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    }
    console.error("HMRC sandbox OAuth request failed.", error);
    return new Response(
      JSON.stringify({ error: "HMRC sandbox authorisation could not be completed." }),
      { status: 500, headers: { "content-type": "application/json; charset=utf-8" } },
    );
  }
});

async function startAuthorization(
  request: Request,
  config: FunctionConfig,
): Promise<Response> {
  requireAllowedOrigin(request, config);
  const user = await requireSupabaseUser(request, config);
  const body: unknown = await request.json().catch(() => {
    throw new HttpError(400, "A JSON request body is required.");
  });
  if (!isObject(body)) throw new HttpError(400, "The request body is invalid.");
  const pubId = body.pubId;
  const serviceArea = body.serviceArea;
  if (typeof pubId !== "string" || !isUuid(pubId)) {
    throw new HttpError(400, "A valid pub ID is required.");
  }
  if (!isServiceArea(serviceArea)) {
    throw new HttpError(400, "A supported HMRC service area is required.");
  }

  await requirePubRole(config, pubId, user.id, serviceArea);
  const scopes = readScopes(serviceArea);
  const state = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = base64Url(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", ownedArrayBuffer(utf8(verifier))),
    ),
  );
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  await removeExpiredStates(config);
  await supabaseRest(config, "hmrc_oauth_states", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      state_hash: await sha256Hex(state),
      pub_id: pubId,
      user_id: user.id,
      service_area: serviceArea,
      pkce_verifier: verifier,
      expires_at: expiresAt,
    }),
  });

  const authorizationUrl = new URL(authorizeEndpoint);
  authorizationUrl.search = new URLSearchParams({
    response_type: "code",
    client_id: config.hmrcClientId,
    scope: scopes.join(" "),
    state,
    redirect_uri: config.redirectUri,
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();
  return jsonResponse(request, config, 200, {
    authorizationUrl: authorizationUrl.toString(),
  });
}

async function completeAuthorization(
  request: Request,
  config: FunctionConfig,
): Promise<Response> {
  const callback = new URL(request.url);
  const state = callback.searchParams.get("state");
  if (!state || state.length > 200) {
    return redirectResult(config, "failed");
  }

  const stateHash = await sha256Hex(state);
  const query = new URLSearchParams({
    state_hash: `eq.${stateHash}`,
    expires_at: `gt.${new Date().toISOString()}`,
    select: "pub_id,user_id,service_area,pkce_verifier",
  });
  const consumed = await supabaseRest(
    config,
    `hmrc_oauth_states?${query.toString()}`,
    { method: "DELETE", headers: { Prefer: "return=representation" } },
  );
  const records = await consumed.json() as OAuthStateRow[];
  const savedState = records[0];
  if (!savedState) return redirectResult(config, "failed");

  const hmrcError = callback.searchParams.get("error");
  const code = callback.searchParams.get("code");
  if (hmrcError || !code || code.length > 4096) {
    return redirectResult(config, "failed", savedState.service_area);
  }

  const scopes = readScopes(savedState.service_area);
  const tokenBody = new URLSearchParams({
    client_secret: config.hmrcClientSecret,
    client_id: config.hmrcClientId,
    grant_type: "authorization_code",
    redirect_uri: config.redirectUri,
    code,
    code_verifier: savedState.pkce_verifier,
  });
  const tokenResponse = await fetch(tokenEndpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: tokenBody,
    signal: AbortSignal.timeout(15000),
  });
  if (!tokenResponse.ok) {
    console.error("HMRC sandbox token exchange failed.", tokenResponse.status);
    return redirectResult(config, "failed", savedState.service_area);
  }
  const tokenPayload: unknown = await tokenResponse.json();
  const tokens = validateTokenResponse(tokenPayload, scopes);
  const encrypted = await encryptTokenPayload(config, tokens);
  await supabaseRest(config, "hmrc_oauth_tokens?on_conflict=pub_id%2Cservice_area", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({
      pub_id: savedState.pub_id,
      service_area: savedState.service_area,
      encrypted_payload: `\\x${toHex(encrypted)}`,
      key_version: config.encryptionKeyVersion,
      expires_at: tokens.expiresAt,
      scopes,
    }),
  });
  return redirectResult(config, "connected", savedState.service_area);
}

function validateTokenResponse(
  value: unknown,
  requestedScopes: string[],
): { accessToken: string; refreshToken: string; expiresAt: string; scopes: string[] } {
  if (
    !isObject(value) ||
    typeof value.access_token !== "string" ||
    !value.access_token.trim() ||
    typeof value.refresh_token !== "string" ||
    !value.refresh_token.trim() ||
    typeof value.token_type !== "string" ||
    value.token_type.toLowerCase() !== "bearer" ||
    typeof value.expires_in !== "number" ||
    !Number.isFinite(value.expires_in) ||
    value.expires_in <= 0 ||
    typeof value.scope !== "string"
  ) {
    throw new HttpError(502, "HMRC returned an incomplete OAuth token response.");
  }
  const grantedScopes = value.scope.split(/\s+/).filter(Boolean);
  if (
    grantedScopes.length === 0 ||
    requestedScopes.some((scope) => !grantedScopes.includes(scope))
  ) {
    throw new HttpError(502, "HMRC did not grant every requested OAuth scope.");
  }
  return {
    accessToken: value.access_token,
    refreshToken: value.refresh_token,
    expiresAt: new Date(Date.now() + value.expires_in * 1000).toISOString(),
    scopes: grantedScopes,
  };
}

async function encryptTokenPayload(
  config: FunctionConfig,
  tokens: { accessToken: string; refreshToken: string; expiresAt: string; scopes: string[] },
): Promise<Uint8Array> {
  const ivBytes = crypto.getRandomValues(new Uint8Array(12));
  const iv = ownedArrayBuffer(ivBytes);
  const key = await crypto.subtle.importKey(
    "raw",
    ownedArrayBuffer(config.encryptionKey),
    { name: "AES-GCM" },
    false,
    ["encrypt"],
  );
  const plaintext = utf8(JSON.stringify({
    access_token: tokens.accessToken,
    refresh_token: tokens.refreshToken,
    token_type: "Bearer",
    expires_at: tokens.expiresAt,
    scopes: tokens.scopes,
  }));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      key,
      ownedArrayBuffer(plaintext),
    ),
  );
  const combined = new Uint8Array(ivBytes.length + ciphertext.length);
  combined.set(ivBytes);
  combined.set(ciphertext, ivBytes.length);
  return combined;
}

async function requireSupabaseUser(
  request: Request,
  config: FunctionConfig,
): Promise<{ id: string }> {
  const authorization = request.headers.get("authorization");
  const bearer = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!bearer) throw new HttpError(401, "A signed-in Supabase session is required.");
  const response = await fetch(`${config.supabaseUrl}/auth/v1/user`, {
    headers: { apikey: config.anonKey, authorization: `Bearer ${bearer}` },
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new HttpError(401, "The Supabase session is invalid or expired.");
  const user: unknown = await response.json();
  if (!isObject(user) || typeof user.id !== "string" || !isUuid(user.id)) {
    throw new HttpError(401, "The Supabase user identity is invalid.");
  }
  return { id: user.id };
}

async function requirePubRole(
  config: FunctionConfig,
  pubId: string,
  userId: string,
  serviceArea: ServiceArea,
): Promise<void> {
  const query = new URLSearchParams({
    select: "role",
    pub_id: `eq.${pubId}`,
    user_id: `eq.${userId}`,
  });
  const response = await supabaseRest(config, `pub_memberships?${query.toString()}`, {
    method: "GET",
  });
  const memberships: unknown = await response.json();
  const role = Array.isArray(memberships) && isObject(memberships[0])
    ? memberships[0].role
    : null;
  const allowed = serviceArea === "vat"
    ? ["owner", "admin", "manager", "finance"]
    : ["owner", "admin", "manager", "payroll"];
  if (typeof role !== "string" || !allowed.includes(role)) {
    throw new HttpError(403, `The ${serviceArea.toUpperCase()} role is required for this pub.`);
  }
}

async function removeExpiredStates(config: FunctionConfig): Promise<void> {
  const query = new URLSearchParams({
    expires_at: `lt.${new Date().toISOString()}`,
  });
  await supabaseRest(config, `hmrc_oauth_states?${query.toString()}`, {
    method: "DELETE",
  });
}

async function supabaseRest(
  config: FunctionConfig,
  path: string,
  init: RequestInit,
): Promise<Response> {
  const response = await fetch(`${config.supabaseUrl}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: config.serviceRoleKey,
      authorization: `Bearer ${config.serviceRoleKey}`,
      "content-type": "application/json",
      ...init.headers,
    },
    signal: init.signal ?? AbortSignal.timeout(10000),
  });
  if (!response.ok) {
    console.error("Supabase service request failed.", response.status);
    throw new HttpError(502, "The secure connection store could not complete the request.");
  }
  return response;
}

function readConfig(): FunctionConfig {
  const appOrigin = requiredEnv("APP_ORIGIN");
  const parsedOrigin = new URL(appOrigin);
  if (
    (parsedOrigin.protocol !== "https:" && parsedOrigin.hostname !== "localhost") ||
    parsedOrigin.origin !== appOrigin
  ) {
    throw new HttpError(500, "APP_ORIGIN must be an exact HTTPS origin (or localhost for development).");
  }
  const returnUrl = new URL(requiredEnv("HMRC_OAUTH_RETURN_URL"));
  if (
    returnUrl.origin !== parsedOrigin.origin ||
    !["https:", "http:"].includes(returnUrl.protocol)
  ) {
    throw new HttpError(500, "The OAuth return URL must be on the configured app origin.");
  }
  const keyText = requiredEnv("HMRC_ENCRYPTION_KEY");
  let encryptionKey: Uint8Array;
  try {
    encryptionKey = Uint8Array.from(atob(keyText), (character) => character.charCodeAt(0));
  } catch {
    throw new HttpError(500, "HMRC_ENCRYPTION_KEY must be base64-encoded key material.");
  }
  if (encryptionKey.length !== 32) {
    throw new HttpError(500, "HMRC_ENCRYPTION_KEY must encode exactly 32 bytes.");
  }
  return {
    supabaseUrl: requiredEnv("SUPABASE_URL").replace(/\/+$/, ""),
    anonKey: requiredEnv("SUPABASE_ANON_KEY"),
    serviceRoleKey: requiredEnv("SUPABASE_SERVICE_ROLE_KEY"),
    appOrigin: parsedOrigin.origin,
    returnUrl,
    hmrcClientId: requiredEnv("HMRC_CLIENT_ID"),
    hmrcClientSecret: requiredEnv("HMRC_CLIENT_SECRET"),
    redirectUri: requiredEnv("HMRC_OAUTH_REDIRECT_URI"),
    encryptionKey,
    encryptionKeyVersion: requiredEnv("HMRC_ENCRYPTION_KEY_VERSION"),
  };
}

function readScopes(serviceArea: ServiceArea): string[] {
  const key = serviceArea === "vat" ? "HMRC_VAT_SCOPES" : "HMRC_PAYE_SCOPES";
  const scopes = requiredEnv(key).split(/\s+/).filter(Boolean);
  if (
    scopes.length === 0 ||
    scopes.some((scope) => !/^[A-Za-z0-9:_-]+$/.test(scope)) ||
    new Set(scopes).size !== scopes.length
  ) {
    throw new HttpError(500, `${key} must contain unique, space-separated OAuth scopes.`);
  }
  return scopes;
}

function corsPreflight(request: Request, config: FunctionConfig): Response {
  requireAllowedOrigin(request, config);
  return new Response(null, {
    status: 204,
    headers: corsHeaders(config),
  });
}

function requireAllowedOrigin(request: Request, config: FunctionConfig): void {
  if (request.headers.get("origin") !== config.appOrigin) {
    throw new HttpError(403, "This app origin is not allowed.");
  }
}

function jsonResponse(
  request: Request,
  config: FunctionConfig,
  status: number,
  body: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders(config),
      "content-type": "application/json; charset=utf-8",
    },
  });
}

function corsHeaders(config: FunctionConfig): HeadersInit {
  return {
    "access-control-allow-origin": config.appOrigin,
    "access-control-allow-headers": "authorization, apikey, content-type",
    "access-control-allow-methods": "POST, GET, OPTIONS",
    vary: "origin",
  };
}

function redirectResult(
  config: FunctionConfig,
  result: "connected" | "failed",
  serviceArea?: ServiceArea,
): Response {
  const destination = new URL(config.returnUrl);
  destination.searchParams.set("hmrcConnection", result);
  if (serviceArea) destination.searchParams.set("serviceArea", serviceArea);
  return Response.redirect(destination, 303);
}

function requiredEnv(name: string): string {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new HttpError(503, `Required server configuration ${name} is missing.`);
  return value;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isServiceArea(value: unknown): value is ServiceArea {
  return value === "vat" || value === "paye";
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function utf8(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

async function sha256Hex(value: string): Promise<string> {
  return toHex(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", ownedArrayBuffer(utf8(value))),
    ),
  );
}

function ownedArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.length);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
