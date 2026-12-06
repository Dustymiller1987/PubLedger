create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 120),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);

create table public.organization_members (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'member')),
  created_at timestamptz not null default now(),
  primary key (organization_id, user_id)
);

create table public.venues (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 120),
  created_at timestamptz not null default now(),
  unique (id, organization_id)
);

create table public.venue_memberships (
  venue_id uuid not null references public.venues(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('manager', 'finance', 'payroll')),
  created_at timestamptz not null default now(),
  primary key (venue_id, user_id)
);

create table public.finance_entries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  venue_id uuid not null,
  entry_date date not null,
  description text not null check (char_length(trim(description)) between 1 and 240),
  category text not null check (char_length(trim(category)) between 1 and 80),
  entry_type text not null check (entry_type in ('income', 'expense')),
  payment_method text check (payment_method in ('cash', 'card', 'other')),
  amount numeric(12, 2) not null check (amount > 0),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (id, organization_id, venue_id),
  foreign key (venue_id, organization_id)
    references public.venues(id, organization_id) on delete restrict
);

create table public.employees (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  venue_id uuid not null,
  full_name text not null check (char_length(trim(full_name)) between 1 and 160),
  job_title text not null default '' check (char_length(job_title) <= 120),
  employee_reference text not null default '' check (char_length(employee_reference) <= 80),
  home_address text not null default '' check (char_length(home_address) <= 600),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (id, organization_id, venue_id),
  foreign key (venue_id, organization_id)
    references public.venues(id, organization_id) on delete restrict
);

create table public.payroll_records (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  venue_id uuid not null,
  employee_id uuid not null,
  pay_period text not null check (char_length(trim(pay_period)) between 1 and 80),
  pay_date date not null,
  gross_pay numeric(12, 2) not null check (gross_pay >= 0),
  tax_deducted numeric(12, 2) not null default 0 check (tax_deducted >= 0),
  ni_deducted numeric(12, 2) not null default 0 check (ni_deducted >= 0),
  pension_deducted numeric(12, 2) not null default 0 check (pension_deducted >= 0),
  other_deductions numeric(12, 2) not null default 0 check (other_deductions >= 0),
  net_preview numeric(12, 2) generated always as (
    gross_pay - tax_deducted - ni_deducted - pension_deducted - other_deductions
  ) stored,
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (id, organization_id, venue_id),
  check (gross_pay >= tax_deducted + ni_deducted + pension_deducted + other_deductions),
  foreign key (venue_id, organization_id)
    references public.venues(id, organization_id) on delete restrict,
  foreign key (employee_id, organization_id, venue_id)
    references public.employees(id, organization_id, venue_id) on delete restrict
);

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  venue_id uuid not null,
  finance_entry_id uuid,
  document_type text not null check (document_type in ('receipt', 'invoice')),
  storage_path text not null unique,
  mime_type text not null check (mime_type in (
    'application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif'
  )),
  size_bytes integer not null check (size_bytes between 1 and 1572864),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  check (storage_path ~ ('^' || organization_id::text || '/' || venue_id::text || '/[^/]+$')),
  foreign key (venue_id, organization_id)
    references public.venues(id, organization_id) on delete restrict,
  foreign key (finance_entry_id, organization_id, venue_id)
    references public.finance_entries(id, organization_id, venue_id) on delete restrict
);

create or replace function public.is_org_member(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.organization_members as om
    where om.organization_id = p_organization_id
      and om.user_id = (select auth.uid())
  );
$$;

create or replace function public.is_org_admin(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.organization_members as om
    where om.organization_id = p_organization_id
      and om.user_id = (select auth.uid())
      and om.role in ('owner', 'admin')
  );
$$;

create or replace function public.can_access_venue(
  p_venue_id uuid,
  p_organization_id uuid,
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
    where v.id = p_venue_id
      and v.organization_id = p_organization_id
      and (
        exists (
          select 1
          from public.organization_members as om
          where om.organization_id = p_organization_id
            and om.user_id = (select auth.uid())
            and om.role in ('owner', 'admin')
        )
        or exists (
          select 1
          from public.venue_memberships as vm
          where vm.venue_id = p_venue_id
            and vm.user_id = (select auth.uid())
            and (p_roles is null or vm.role = any(p_roles))
        )
      )
  );
$$;

create or replace function public.is_venue_org_admin(p_venue_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.venues as v
    join public.organization_members as om
      on om.organization_id = v.organization_id
    where v.id = p_venue_id
      and om.user_id = (select auth.uid())
      and om.role in ('owner', 'admin')
  );
$$;

create or replace function public.can_assign_venue_user(p_venue_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.venues as v
    join public.organization_members as admin_member
      on admin_member.organization_id = v.organization_id
    join public.organization_members as target_member
      on target_member.organization_id = v.organization_id
    where v.id = p_venue_id
      and admin_member.user_id = (select auth.uid())
      and admin_member.role in ('owner', 'admin')
      and target_member.user_id = p_user_id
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
    then public.can_access_venue(parts[2]::uuid, parts[1]::uuid, p_roles)
    else false
  end
  from (select storage.foldername(p_object_name) as parts) as object_path;
$$;

revoke all on function public.is_org_member(uuid) from public;
revoke all on function public.is_org_admin(uuid) from public;
revoke all on function public.can_access_venue(uuid, uuid, text[]) from public;
revoke all on function public.is_venue_org_admin(uuid) from public;
revoke all on function public.can_assign_venue_user(uuid, uuid) from public;
revoke all on function public.can_access_trial_document_path(text, text[]) from public;

grant execute on function public.is_org_member(uuid) to authenticated;
grant execute on function public.is_org_admin(uuid) to authenticated;
grant execute on function public.can_access_venue(uuid, uuid, text[]) to authenticated;
grant execute on function public.is_venue_org_admin(uuid) to authenticated;
grant execute on function public.can_assign_venue_user(uuid, uuid) to authenticated;
grant execute on function public.can_access_trial_document_path(text, text[]) to authenticated;

alter table public.organizations enable row level security;
alter table public.organization_members enable row level security;
alter table public.venues enable row level security;
alter table public.venue_memberships enable row level security;
alter table public.finance_entries enable row level security;
alter table public.employees enable row level security;
alter table public.payroll_records enable row level security;
alter table public.documents enable row level security;

grant usage on schema public to authenticated;

revoke all on table public.organizations from public, anon;
revoke all on table public.organization_members from public, anon;
revoke all on table public.venues from public, anon;
revoke all on table public.venue_memberships from public, anon;
revoke all on table public.finance_entries from public, anon;
revoke all on table public.employees from public, anon;
revoke all on table public.payroll_records from public, anon;
revoke all on table public.documents from public, anon;

grant select, update on table public.organizations to authenticated;
grant select, insert, update, delete on table public.organization_members to authenticated;
grant select, insert, update on table public.venues to authenticated;
grant select, insert, update, delete on table public.venue_memberships to authenticated;
grant select, insert on table public.finance_entries to authenticated;
grant select, insert, update on table public.employees to authenticated;
grant select, insert, update on table public.payroll_records to authenticated;
grant select, insert on table public.documents to authenticated;

create policy organizations_select_member
  on public.organizations for select to authenticated
  using (public.is_org_member(id));

create policy organizations_update_admin
  on public.organizations for update to authenticated
  using (public.is_org_admin(id))
  with check (public.is_org_admin(id));

create policy organization_members_select_self_or_admin
  on public.organization_members for select to authenticated
  using (user_id = (select auth.uid()) or public.is_org_admin(organization_id));

create policy organization_members_insert_admin
  on public.organization_members for insert to authenticated
  with check (public.is_org_admin(organization_id));

create policy organization_members_update_admin
  on public.organization_members for update to authenticated
  using (public.is_org_admin(organization_id))
  with check (public.is_org_admin(organization_id));

create policy organization_members_delete_admin
  on public.organization_members for delete to authenticated
  using (public.is_org_admin(organization_id));

create policy venues_select_assigned
  on public.venues for select to authenticated
  using (public.can_access_venue(id, organization_id));

create policy venues_insert_admin
  on public.venues for insert to authenticated
  with check (public.is_org_admin(organization_id));

create policy venues_update_admin
  on public.venues for update to authenticated
  using (public.is_org_admin(organization_id))
  with check (public.is_org_admin(organization_id));

create policy venue_memberships_select_self_or_admin
  on public.venue_memberships for select to authenticated
  using (user_id = (select auth.uid()) or public.is_venue_org_admin(venue_id));

create policy venue_memberships_insert_admin
  on public.venue_memberships for insert to authenticated
  with check (public.can_assign_venue_user(venue_id, user_id));

create policy venue_memberships_update_admin
  on public.venue_memberships for update to authenticated
  using (public.is_venue_org_admin(venue_id))
  with check (public.can_assign_venue_user(venue_id, user_id));

create policy venue_memberships_delete_admin
  on public.venue_memberships for delete to authenticated
  using (public.is_venue_org_admin(venue_id));

create policy finance_entries_select_assigned
  on public.finance_entries for select to authenticated
  using (public.can_access_venue(venue_id, organization_id, array['manager', 'finance']));

create policy finance_entries_insert_assigned
  on public.finance_entries for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and public.can_access_venue(venue_id, organization_id, array['manager', 'finance'])
  );

create policy employees_select_payroll
  on public.employees for select to authenticated
  using (public.can_access_venue(venue_id, organization_id, array['manager', 'payroll']));

create policy employees_insert_payroll
  on public.employees for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and public.can_access_venue(venue_id, organization_id, array['manager', 'payroll'])
  );

create policy employees_update_payroll
  on public.employees for update to authenticated
  using (public.can_access_venue(venue_id, organization_id, array['manager', 'payroll']))
  with check (public.can_access_venue(venue_id, organization_id, array['manager', 'payroll']));

create policy payroll_records_select_payroll
  on public.payroll_records for select to authenticated
  using (public.can_access_venue(venue_id, organization_id, array['manager', 'payroll']));

create policy payroll_records_insert_payroll
  on public.payroll_records for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and public.can_access_venue(venue_id, organization_id, array['manager', 'payroll'])
  );

create policy payroll_records_update_payroll
  on public.payroll_records for update to authenticated
  using (public.can_access_venue(venue_id, organization_id, array['manager', 'payroll']))
  with check (public.can_access_venue(venue_id, organization_id, array['manager', 'payroll']));

create policy documents_select_finance
  on public.documents for select to authenticated
  using (public.can_access_venue(venue_id, organization_id, array['manager', 'finance']));

create policy documents_insert_finance
  on public.documents for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and public.can_access_venue(venue_id, organization_id, array['manager', 'finance'])
  );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'taproom-trial-documents',
  'taproom-trial-documents',
  false,
  1572864,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create policy trial_documents_select_assigned
  on storage.objects for select to authenticated
  using (
    bucket_id = 'taproom-trial-documents'
    and public.can_access_trial_document_path(name, array['manager', 'finance'])
  );

create policy trial_documents_insert_assigned
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'taproom-trial-documents'
    and public.can_access_trial_document_path(name, array['manager', 'finance'])
  );

