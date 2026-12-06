create table public.pub_document_settings (
  pub_id uuid primary key references public.pubs(id) on delete cascade,
  trading_name text check (trading_name is null or char_length(trading_name) <= 160),
  business_address text not null default '' check (char_length(business_address) <= 600),
  contact_email text not null default '' check (char_length(contact_email) <= 254),
  contact_phone text not null default '' check (char_length(contact_phone) <= 40),
  website text not null default '' check (char_length(website) <= 200),
  invoice_prefix text not null default 'INV' check (char_length(trim(invoice_prefix)) between 1 and 24),
  catering_invoices_enabled boolean not null default false,
  invoice_template text not null default 'classic' check (invoice_template in ('classic', 'modern')),
  invoice_brand_color text not null default '#2c6849' check (invoice_brand_color ~ '^#[0-9A-Fa-f]{6}$'),
  payslip_template text not null default 'classic' check (payslip_template in ('classic', 'modern')),
  payslip_brand_color text not null default '#2c6849' check (payslip_brand_color ~ '^#[0-9A-Fa-f]{6}$'),
  updated_at timestamptz not null default now()
);

insert into public.pub_document_settings (pub_id)
select id from public.pubs
on conflict (pub_id) do nothing;

alter table public.pub_document_settings enable row level security;
revoke all on table public.pub_document_settings from public, anon;
grant select, insert, update on table public.pub_document_settings to authenticated;

create policy pub_document_settings_select_member
  on public.pub_document_settings for select to authenticated
  using (public.can_access_pub(pub_id));

create policy pub_document_settings_insert_admin
  on public.pub_document_settings for insert to authenticated
  with check (public.can_access_pub(pub_id, array['owner', 'admin']));

create policy pub_document_settings_update_admin
  on public.pub_document_settings for update to authenticated
  using (public.can_access_pub(pub_id, array['owner', 'admin']))
  with check (public.can_access_pub(pub_id, array['owner', 'admin']));

create or replace function public.update_pub_document_profile(
  p_pub_id uuid,
  p_legal_name text,
  p_vat_registration_number text,
  p_paye_reference text,
  p_trading_name text,
  p_business_address text,
  p_contact_email text,
  p_contact_phone text,
  p_website text,
  p_invoice_prefix text,
  p_catering_invoices_enabled boolean,
  p_invoice_template text,
  p_invoice_brand_color text,
  p_payslip_template text,
  p_payslip_brand_color text
)
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  update public.pubs
  set legal_name = btrim(p_legal_name),
      vat_registration_number = nullif(btrim(coalesce(p_vat_registration_number, '')), ''),
      paye_reference = nullif(btrim(coalesce(p_paye_reference, '')), '')
  where id = p_pub_id;
  if not found then
    raise exception 'Company profile not found or you do not have permission to edit it.';
  end if;

  update public.pub_document_settings
  set trading_name = nullif(btrim(coalesce(p_trading_name, '')), ''),
      business_address = btrim(coalesce(p_business_address, '')),
      contact_email = btrim(coalesce(p_contact_email, '')),
      contact_phone = btrim(coalesce(p_contact_phone, '')),
      website = btrim(coalesce(p_website, '')),
      invoice_prefix = btrim(coalesce(p_invoice_prefix, 'INV')),
      catering_invoices_enabled = coalesce(p_catering_invoices_enabled, false),
      invoice_template = coalesce(p_invoice_template, 'classic'),
      invoice_brand_color = coalesce(p_invoice_brand_color, '#2c6849'),
      payslip_template = coalesce(p_payslip_template, 'classic'),
      payslip_brand_color = coalesce(p_payslip_brand_color, '#2c6849'),
      updated_at = now()
  where pub_id = p_pub_id;
  if not found then
    raise exception 'Document settings not found or you do not have permission to edit them.';
  end if;
  return true;
end;
$$;

revoke all on function public.update_pub_document_profile(
  uuid, text, text, text, text, text, text, text, text, text, boolean, text, text, text, text
) from public, anon;
grant execute on function public.update_pub_document_profile(
  uuid, text, text, text, text, text, text, text, text, text, boolean, text, text, text, text
) to authenticated;

create or replace function public.create_pub_workspace(
  p_legal_name text,
  p_vat_registration_number text default null,
  p_paye_reference text default null,
  p_trading_name text default null,
  p_business_address text default '',
  p_contact_email text default '',
  p_contact_phone text default '',
  p_website text default '',
  p_invoice_prefix text default 'INV',
  p_catering_invoices_enabled boolean default false,
  p_invoice_template text default 'classic',
  p_invoice_brand_color text default '#2c6849',
  p_payslip_template text default 'classic',
  p_payslip_brand_color text default '#2c6849'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_organization_id uuid;
  v_pub_id uuid;
  v_legal_name text := btrim(p_legal_name);
begin
  if v_user_id is null then
    raise exception 'Sign in before creating a pub workspace.';
  end if;

  if char_length(v_legal_name) not between 1 and 120 then
    raise exception 'Company legal name must contain 1 to 120 characters.';
  end if;

  if exists (
    select 1 from public.pub_memberships where user_id = v_user_id
  ) then
    raise exception 'This account already has a pub workspace. Ask an owner to grant access to another pub.';
  end if;

  insert into public.organizations (name, created_by)
  values (v_legal_name, v_user_id)
  returning id into v_organization_id;

  insert into public.organization_members (organization_id, user_id, role)
  values (v_organization_id, v_user_id, 'owner');

  insert into public.pubs (
    organization_id, legal_name, vat_registration_number, paye_reference
  )
  values (
    v_organization_id,
    v_legal_name,
    nullif(btrim(coalesce(p_vat_registration_number, '')), ''),
    nullif(btrim(coalesce(p_paye_reference, '')), '')
  )
  returning id into v_pub_id;

  insert into public.pub_memberships (pub_id, user_id, role)
  values (v_pub_id, v_user_id, 'owner');

  insert into public.pub_document_settings (
    pub_id, trading_name, business_address, contact_email, contact_phone, website,
    invoice_prefix, catering_invoices_enabled, invoice_template,
    invoice_brand_color, payslip_template, payslip_brand_color
  )
  values (
    v_pub_id,
    nullif(btrim(coalesce(p_trading_name, '')), ''),
    btrim(coalesce(p_business_address, '')),
    btrim(coalesce(p_contact_email, '')),
    btrim(coalesce(p_contact_phone, '')),
    btrim(coalesce(p_website, '')),
    btrim(coalesce(p_invoice_prefix, 'INV')),
    coalesce(p_catering_invoices_enabled, false),
    coalesce(p_invoice_template, 'classic'),
    coalesce(p_invoice_brand_color, '#2c6849'),
    coalesce(p_payslip_template, 'classic'),
    coalesce(p_payslip_brand_color, '#2c6849')
  );

  return v_pub_id;
end;
$$;

revoke all on function public.create_pub_workspace(
  text, text, text, text, text, text, text, text, text, boolean, text, text, text, text
) from public, anon;
grant execute on function public.create_pub_workspace(
  text, text, text, text, text, text, text, text, text, boolean, text, text, text, text
) to authenticated;
