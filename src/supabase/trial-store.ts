import type { User } from "@supabase/supabase-js";
import type { PubRole } from "../domain/pub-context.js";
import type {
  Database,
  PubDocumentSettingsRow,
  ShadowTrialEntryRow,
  ShadowTrialFeedbackRow,
  ShadowVatTransactionRow,
} from "./database.types.js";

export interface PubChoice {
  id: string;
  name: string;
  role: PubRole;
}

export interface TrialWorkspace {
  entries: ShadowTrialEntryRow[];
  feedback: ShadowTrialFeedbackRow[];
  vatTransactions: ShadowVatTransactionRow[];
}

export interface PubDocumentProfile {
  legalName: string;
  vatRegistrationNumber: string;
  payeReference: string;
  settings: Omit<PubDocumentSettingsRow, "pub_id" | "updated_at">;
}

type Client = import("@supabase/supabase-js").SupabaseClient<Database>;

export async function loadPubDocumentProfile(
  client: Client,
  pubId: string,
): Promise<PubDocumentProfile> {
  const [pub, settings] = await Promise.all([
    client
      .from("pubs")
      .select("id, legal_name, vat_registration_number, paye_reference")
      .eq("id", pubId)
      .single(),
    client
      .from("pub_document_settings")
      .select("*")
      .eq("pub_id", pubId)
      .single(),
  ]);
  if (pub.error) throw pub.error;
  if (settings.error) throw settings.error;
  return {
    legalName: pub.data.legal_name,
    vatRegistrationNumber: pub.data.vat_registration_number ?? "",
    payeReference: pub.data.paye_reference ?? "",
    settings: {
      trading_name: settings.data.trading_name,
      business_address: settings.data.business_address,
      contact_email: settings.data.contact_email,
      contact_phone: settings.data.contact_phone,
      website: settings.data.website,
      invoice_prefix: settings.data.invoice_prefix,
      catering_invoices_enabled: settings.data.catering_invoices_enabled,
      invoice_template: settings.data.invoice_template,
      invoice_brand_color: settings.data.invoice_brand_color,
      payslip_template: settings.data.payslip_template,
      payslip_brand_color: settings.data.payslip_brand_color,
    },
  };
}

export async function savePubDocumentProfile(
  client: Client,
  pubId: string,
  profile: PubDocumentProfile,
): Promise<void> {
  const { data, error } = await client.rpc("update_pub_document_profile", {
    p_pub_id: pubId,
    p_legal_name: profile.legalName,
    p_vat_registration_number: profile.vatRegistrationNumber || null,
    p_paye_reference: profile.payeReference || null,
    p_trading_name: profile.settings.trading_name,
    p_business_address: profile.settings.business_address,
    p_contact_email: profile.settings.contact_email,
    p_contact_phone: profile.settings.contact_phone,
    p_website: profile.settings.website,
    p_invoice_prefix: profile.settings.invoice_prefix,
    p_catering_invoices_enabled: profile.settings.catering_invoices_enabled,
    p_invoice_template: profile.settings.invoice_template,
    p_invoice_brand_color: profile.settings.invoice_brand_color,
    p_payslip_template: profile.settings.payslip_template,
    p_payslip_brand_color: profile.settings.payslip_brand_color,
  });
  if (error) throw error;
  if (!data) throw new Error("The company profile was not updated.");
}

export async function createPubWorkspace(
  client: Client,
  profile: PubDocumentProfile,
): Promise<string> {
  const { data, error } = await client.rpc("create_pub_workspace", {
    p_legal_name: profile.legalName,
    p_vat_registration_number: profile.vatRegistrationNumber || null,
    p_paye_reference: profile.payeReference || null,
    p_trading_name: profile.settings.trading_name,
    p_business_address: profile.settings.business_address,
    p_contact_email: profile.settings.contact_email,
    p_contact_phone: profile.settings.contact_phone,
    p_website: profile.settings.website,
    p_invoice_prefix: profile.settings.invoice_prefix,
    p_catering_invoices_enabled: profile.settings.catering_invoices_enabled,
    p_invoice_template: profile.settings.invoice_template,
    p_invoice_brand_color: profile.settings.invoice_brand_color,
    p_payslip_template: profile.settings.payslip_template,
    p_payslip_brand_color: profile.settings.payslip_brand_color,
  });
  if (error) throw error;
  if (!data) throw new Error("The company workspace was not created.");
  return data;
}

export async function listUserPubs(client: Client, user: User): Promise<PubChoice[]> {
  const { data: memberships, error: membershipError } = await client
    .from("pub_memberships")
    .select("pub_id, role")
    .eq("user_id", user.id);
  if (membershipError) throw membershipError;
  if (!memberships?.length) return [];

  const { data: pubs, error: pubError } = await client
    .from("pubs")
    .select("id, legal_name")
    .in("id", memberships.map((membership) => membership.pub_id));
  if (pubError) throw pubError;

  const roleByPub = new Map(memberships.map(({ pub_id, role }) => [pub_id, role]));
  return (pubs ?? []).map((pub) => {
    const role = roleByPub.get(pub.id);
    if (!role) throw new Error("Pub membership data is inconsistent.");
    return { id: pub.id, name: pub.legal_name, role };
  });
}

export async function loadTrialWorkspace(
  client: Client,
  pubId: string,
): Promise<TrialWorkspace> {
  const [entries, feedback, vatTransactions] = await Promise.all([
    client
      .from("shadow_trial_entries")
      .select("*")
      .eq("pub_id", pubId)
      .order("entry_date", { ascending: false }),
    client
      .from("shadow_trial_feedback")
      .select("*")
      .eq("pub_id", pubId)
      .order("created_at", { ascending: false }),
    client
      .from("shadow_vat_transactions")
      .select("*")
      .eq("pub_id", pubId)
      .order("tax_point_date", { ascending: false }),
  ]);
  if (entries.error) throw entries.error;
  if (feedback.error) throw feedback.error;
  if (vatTransactions.error) throw vatTransactions.error;
  return {
    entries: entries.data ?? [],
    feedback: feedback.data ?? [],
    vatTransactions: vatTransactions.data ?? [],
  };
}

export async function insertTrialEntry(
  client: Client,
  pubId: string,
  userId: string,
  row: Omit<
    Database["public"]["Tables"]["shadow_trial_entries"]["Insert"],
    "pub_id" | "created_by"
  >,
): Promise<void> {
  const { error } = await client.from("shadow_trial_entries").insert({
    ...row,
    pub_id: pubId,
    created_by: userId,
  });
  if (error) throw error;
}

export async function insertTrialFeedback(
  client: Client,
  pubId: string,
  userId: string,
  row: Omit<
    Database["public"]["Tables"]["shadow_trial_feedback"]["Insert"],
    "pub_id" | "created_by"
  >,
): Promise<void> {
  const { error } = await client.from("shadow_trial_feedback").insert({
    ...row,
    pub_id: pubId,
    created_by: userId,
  });
  if (error) throw error;
}

export async function insertVatTransaction(
  client: Client,
  pubId: string,
  userId: string,
  row: Omit<
    Database["public"]["Tables"]["shadow_vat_transactions"]["Insert"],
    "pub_id" | "created_by"
  >,
): Promise<void> {
  const { error } = await client.from("shadow_vat_transactions").insert({
    ...row,
    pub_id: pubId,
    created_by: userId,
  });
  if (error) throw error;
}

export async function clearTrialWorkspace(
  client: Client,
  pubId: string,
): Promise<void> {
  for (const table of [
    "shadow_trial_entries",
    "shadow_trial_feedback",
    "shadow_vat_transactions",
  ] as const) {
    const { error } = await client.from(table).delete().eq("pub_id", pubId);
    if (error) throw error;
  }
}
