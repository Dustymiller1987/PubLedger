create table public.pubs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  legal_name text not null check (char_length(trim(legal_name)) between 1 and 160),
  vat_registration_number text check (
    vat_registration_number is null or char_length(trim(vat_registration_number)) between 1 and 32
  ),
  paye_reference text check (
    paye_reference is null or char_length(trim(paye_reference)) between 1 and 32
  ),
  created_at timestamptz not null default now(),
  unique (id, organization_id),
  unique (organization_id, vat_registration_number),
  unique (organization_id, paye_reference)
);

alter table public.documents
  drop constraint  if exists documents_finance_entry_id_organization_id_venue_id_fkey,
  drop constraint if exists documents_venue_id_organization_id_fkey,
  drop constraint if exists documents_storage_path_check;

alter table public.payroll_records
  drop constraint if exists payroll_records_employee_id_organization_id_venue_id_fkey,
  drop constraint if exists payroll_records_venue_id_organization_id_fkey,
  drop constraint if exists payroll_records_id_organization_id_venue_id_key;

alter table public.finance_entries
  drop constraint if exists finance_entries_venue_id_organization_id_fkey,
  drop constraint if exists finance_entries_id_organization_id_venue_id_key;

alter table public.employees
  drop constraint if exists employees_venue_id_organization_id_fkey,
  drop constraint if exists employees_id_organization_id_venue_id_key;

alter table public.venue_memberships
  drop constraint if exists venue_memberships_venue_id_fkey;

alter table public.venues
  add column pub_id uuid not null,
  add constraint venues_pub_id_organization_id_fkey
    foreign key (pub_id, organization_id)
    references public.pubs(id, organization_id) on delete restrict,
  add constraint venues_id_pub_id_key unique (id, pub_id),
  add constraint venues_id_pub_id_organization_id_key unique (id, pub_id, organization_id);

alter table public.venue_memberships
  add column pub_id uuid not null,
  add constraint venue_memberships_venue_id_pub_id_fkey
    foreign key (venue_id, pub_id)
    references public.venues(id, pub_id) on delete cascade;

alter table public.finance_entries
  add column pub_id uuid not null,
  add constraint finance_entries_id_pub_id_organization_id_venue_id_key
    unique (id, pub_id, organization_id, venue_id),
  add constraint finance_entries_venue_pub_organization_fkey
    foreign key (venue_id, pub_id, organization_id)
    references public.venues(id, pub_id, organization_id) on delete restrict;

alter table public.employees
  add column pub_id uuid not null,
  add constraint employees_id_pub_id_organization_id_venue_id_key
    unique (id, pub_id, organization_id, venue_id),
  add constraint employees_venue_pub_organization_fkey
    foreign key (venue_id, pub_id, organization_id)
    references public.venues(id, pub_id, organization_id) on delete restrict;

alter table public.payroll_records
  add column pub_id uuid not null,
  add constraint payroll_records_id_pub_id_organization_id_venue_id_key
    unique (id, pub_id, organization_id, venue_id),
  add constraint payroll_records_venue_pub_organization_fkey
    foreign key (venue_id, pub_id, organization_id)
    references public.venues(id, pub_id, organization_id) on delete restrict,
  add constraint payroll_records_employee_pub_organization_venue_fkey
    foreign key (employee_id, pub_id, organization_id, venue_id)
    references public.employees(id, pub_id, organization_id, venue_id) on delete restrict;

alter table public.documents
  add column pub_id uuid not null,
  add constraint documents_venue_pub_organization_fkey
    foreign key (venue_id, pub_id, organization_id)
    references public.venues(id, pub_id, organization_id) on delete restrict,
  add constraint documents_finance_entry_pub_organization_venue_fkey
    foreign key (finance_entry_id, pub_id, organization_id, venue_id)
    references public.finance_entries(id, pub_id, organization_id, venue_id) on delete restrict,
  add constraint documents_storage_path_pub_scoped_check
    check (storage_path ~ (
      '^' || pub_id::text || '/' || venue_id::text || '/[^/]+$'
    ));

create table public.pub_memberships (
  pub_id uuid not null references public.pubs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'member', 'manager', 'finance', 'payroll')),
  created_at timestamptz not null default now(),
  primary key (pub_id, user_id)
);

alter table public.venue_memberships
  add constraint venue_memberships_pub_user_fkey
    foreign key (pub_id, user_id)
    references public.pub_memberships(pub_id, user_id) on delete cascade;

create or replace function public.can_access_pub(
  p_pub_id uuid,
  p_roles text[] default null
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.pub_memberships as pm
    where pm.pub_id = p_pub_id
      and pm.user_id = (select auth.uid())
      and (
        pm.role in ('owner', 'admin')
        or p_roles is null
        or pm.role = any(p_roles)
      )
  );
$$;

create or replace function public.can_access_pub_venue(
  p_pub_id uuid,
  p_venue_id uuid,
  p_roles text[] default null
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.venues as v
    join public.pub_memberships as pm
      on pm.pub_id = v.pub_id
    where v.id = p_venue_id
      and v.pub_id = p_pub_id
      and pm.user_id = (select auth.uid())
      and (
        pm.role in ('owner', 'admin')
        or (p_roles is null and pm.role in ('manager', 'finance', 'payroll'))
        or pm.role = any(p_roles)
        or exists (
          select 1
          from public.venue_memberships as vm
          where vm.venue_id = v.id
            and vm.pub_id = v.pub_id
            and vm.user_id = (select auth.uid())
            and (p_roles is null or vm.role = any(p_roles))
        )
      )
  );
$$;

create or replace function public.can_access_trial_document_path(
  p_object_name text,
  p_roles text[]
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when parts[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      and parts[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then public.can_access_pub_venue(parts[1]::uuid, parts[2]::uuid, p_roles)
    else false
  end
  from (select storage.foldername(p_object_name) as parts) as object_path;
$$;

revoke all on function public.can_access_venue(uuid, uuid, text[]) from public, authenticated;
revoke all on function public.is_venue_org_admin(uuid) from public, authenticated;
revoke all on function public.can_assign_venue_user(uuid, uuid) from public, authenticated;
revoke all on function public.can_access_trial_document_path(text, text[]) from public, authenticated;
revoke all on function public.can_access_pub(uuid, text[]) from public;
revoke all on function public.can_access_pub_venue(uuid, uuid, text[]) from public;

grant execute on function public.can_access_pub(uuid, text[]) to authenticated;
grant execute on function public.can_access_pub_venue(uuid, uuid, text[]) to authenticated;
grant execute on function public.can_access_trial_document_path(text, text[]) to authenticated;

alter table public.pubs enable row level security;
alter table public.pub_memberships enable row level security;

drop policy if exists venues_select_assigned on public.venues;
drop policy if exists venues_insert_admin on public.venues;
drop policy if exists venues_update_admin on public.venues;
drop policy if exists venue_memberships_select_self_or_admin on public.venue_memberships;
drop policy if exists venue_memberships_insert_admin on public.venue_memberships;
drop policy if exists venue_memberships_update_admin on public.venue_memberships;
drop policy if exists venue_memberships_delete_admin on public.venue_memberships;
drop policy if exists finance_entries_select_assigned on public.finance_entries;
drop policy if exists finance_entries_insert_assigned on public.finance_entries;
drop policy if exists employees_select_payroll on public.employees;
drop policy if exists employees_insert_payroll on public.employees;
drop policy if exists employees_update_payroll on public.employees;
drop policy if exists payroll_records_select_payroll on public.payroll_records;
drop policy if exists payroll_records_insert_payroll on public.payroll_records;
drop policy if exists payroll_records_update_payroll on public.payroll_records;
drop policy if exists documents_select_finance on public.documents;
drop policy if exists documents_insert_finance on public.documents;
drop policy if exists trial_documents_select_assigned on storage.objects;
drop policy if exists trial_documents_insert_assigned on storage.objects;

revoke all on table public.pubs, public.pub_memberships from public, anon;
grant select, update on table public.pubs to authenticated;
grant select, insert, update, delete on table public.pub_memberships to authenticated;

create policy pubs_select_assigned
  on public.pubs for select to authenticated
  using (public.can_access_pub(id));

create policy pubs_update_admin
  on public.pubs for update to authenticated
  using (public.can_access_pub(id, array['owner', 'admin']))
  with check (public.can_access_pub(id, array['owner', 'admin']));

create policy pub_memberships_select_self_or_admin
  on public.pub_memberships for select to authenticated
  using (
    user_id = (select auth.uid())
    or public.can_access_pub(pub_id, array['owner', 'admin'])
  );

create policy pub_memberships_insert_admin
  on public.pub_memberships for insert to authenticated
  with check (public.can_access_pub(pub_id, array['owner', 'admin']));

create policy pub_memberships_update_admin
  on public.pub_memberships for update to authenticated
  using (public.can_access_pub(pub_id, array['owner', 'admin']))
  with check (public.can_access_pub(pub_id, array['owner', 'admin']));

create policy pub_memberships_delete_admin
  on public.pub_memberships for delete to authenticated
  using (public.can_access_pub(pub_id, array['owner', 'admin']));

create policy venues_select_pub_member
  on public.venues for select to authenticated
  using (public.can_access_pub_venue(pub_id, id));

create policy venues_insert_pub_admin
  on public.venues for insert to authenticated
  with check (public.can_access_pub(pub_id, array['owner', 'admin']));

create policy venues_update_pub_admin
  on public.venues for update to authenticated
  using (public.can_access_pub(pub_id, array['owner', 'admin']))
  with check (public.can_access_pub(pub_id, array['owner', 'admin']));

create policy venue_memberships_select_pub_member
  on public.venue_memberships for select to authenticated
  using (
    user_id = (select auth.uid())
    or public.can_access_pub(pub_id, array['owner', 'admin'])
  );

create policy venue_memberships_insert_pub_admin
  on public.venue_memberships for insert to authenticated
  with check (
    public.can_access_pub(pub_id, array['owner', 'admin'])
    and exists (
      select 1
      from public.pub_memberships as target
      where target.pub_id = venue_memberships.pub_id
        and target.user_id = venue_memberships.user_id
    )
  );

create policy venue_memberships_update_pub_admin
  on public.venue_memberships for update to authenticated
  using (public.can_access_pub(pub_id, array['owner', 'admin']))
  with check (
    public.can_access_pub(pub_id, array['owner', 'admin'])
    and exists (
      select 1
      from public.pub_memberships as target
      where target.pub_id = venue_memberships.pub_id
        and target.user_id = venue_memberships.user_id
    )
  );

create policy venue_memberships_delete_pub_admin
  on public.venue_memberships for delete to authenticated
  using (public.can_access_pub(pub_id, array['owner', 'admin']));

create policy finance_entries_select_pub
  on public.finance_entries for select to authenticated
  using (public.can_access_pub_venue(pub_id, venue_id, array['manager', 'finance']));

create policy finance_entries_insert_pub
  on public.finance_entries for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and public.can_access_pub_venue(pub_id, venue_id, array['manager', 'finance'])
  );

create policy employees_select_pub_payroll
  on public.employees for select to authenticated
  using (public.can_access_pub_venue(pub_id, venue_id, array['manager', 'payroll']));

create policy employees_insert_pub_payroll
  on public.employees for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and public.can_access_pub_venue(pub_id, venue_id, array['manager', 'payroll'])
  );

create policy employees_update_pub_payroll
  on public.employees for update to authenticated
  using (public.can_access_pub_venue(pub_id, venue_id, array['manager', 'payroll']))
  with check (public.can_access_pub_venue(pub_id, venue_id, array['manager', 'payroll']));

create policy payroll_records_select_pub_payroll
  on public.payroll_records for select to authenticated
  using (public.can_access_pub_venue(pub_id, venue_id, array['manager', 'payroll']));

create policy payroll_records_insert_pub_payroll
  on public.payroll_records for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and public.can_access_pub_venue(pub_id, venue_id, array['manager', 'payroll'])
  );

create policy payroll_records_update_pub_payroll
  on public.payroll_records for update to authenticated
  using (public.can_access_pub_venue(pub_id, venue_id, array['manager', 'payroll']))
  with check (public.can_access_pub_venue(pub_id, venue_id, array['manager', 'payroll']));

create policy documents_select_pub_finance
  on public.documents for select to authenticated
  using (public.can_access_pub_venue(pub_id, venue_id, array['manager', 'finance']));

create policy documents_insert_pub_finance
  on public.documents for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and public.can_access_pub_venue(pub_id, venue_id, array['manager', 'finance'])
  );

create policy trial_documents_select_pub
  on storage.objects for select to authenticated
  using (
    bucket_id = 'taproom-trial-documents'
    and public.can_access_trial_document_path(name, array['manager', 'finance'])
  );

create policy trial_documents_insert_pub
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'taproom-trial-documents'
    and public.can_access_trial_document_path(name, array['manager', 'finance'])
  );
