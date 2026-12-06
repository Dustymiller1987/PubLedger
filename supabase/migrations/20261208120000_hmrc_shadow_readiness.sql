create table public.hmrc_oauth_tokens (
  pub_id uuid not null references public.pubs(id) on delete cascade,
  service_area text not null check (service_area in ('vat', 'paye')),
  encrypted_payload bytea not null check (octet_length(encrypted_payload) > 0),
  key_version text not null check (char_length(trim(key_version)) between 1 and 120),
  expires_at timestamptz not null,
  scopes text[] not null check (
    cardinality(scopes) > 0
    and array_position(scopes, '') is null
  ),
  updated_at timestamptz not null default now(),
  primary key (pub_id, service_area)
);

alter table public.hmrc_oauth_tokens enable row level security;

revoke all on table public.hmrc_oauth_tokens from public, anon, authenticated;
grant select, insert, update, delete on table public.hmrc_oauth_tokens to service_role;

comment on table public.hmrc_oauth_tokens is
  'Per-pub HMRC OAuth token ciphertext only; encrypt/decrypt in trusted server code with a managed key.';
