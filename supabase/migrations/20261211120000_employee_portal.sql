create table public.portal_employees (
  id uuid primary key default gen_random_uuid(),
  pub_id uuid not null references public.pubs(id) on delete cascade,
  auth_user_id uuid unique references auth.users(id) on delete set null,
  full_name text not null check (char_length(trim(full_name)) between 1 and 160),
  work_email text not null check (char_length(trim(work_email)) between 3 and 254),
  job_title text not null default '' check (char_length(job_title) <= 120),
  employee_reference text not null default '' check (char_length(employee_reference) <= 80),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (id, pub_id)
);

create unique index portal_employees_work_email_unique
  on public.portal_employees (lower(work_email));

create table public.portal_shifts (
  id uuid primary key default gen_random_uuid(),
  pub_id uuid not null,
  employee_id uuid not null,
  shift_date date not null,
  starts_at time not null,
  ends_at time not null,
  break_minutes integer not null default 0 check (break_minutes between 0 and 720),
  actual_hours numeric(6, 2) check (actual_hours is null or actual_hours between 0 and 24),
  published boolean not null default true,
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  check (ends_at <> starts_at),
  foreign key (employee_id, pub_id)
    references public.portal_employees(id, pub_id) on delete cascade
);

create table public.portal_payslips (
  id uuid primary key default gen_random_uuid(),
  pub_id uuid not null,
  employee_id uuid not null,
  period_start date not null,
  period_end date not null,
  pay_date date not null,
  gross_pay_pence integer not null check (gross_pay_pence >= 0),
  tax_deducted_pence integer not null default 0 check (tax_deducted_pence >= 0),
  ni_deducted_pence integer not null default 0 check (ni_deducted_pence >= 0),
  pension_deducted_pence integer not null default 0 check (pension_deducted_pence >= 0),
  other_deductions_pence integer not null default 0 check (other_deductions_pence >= 0),
  net_pay_pence integer generated always as (
    gross_pay_pence - tax_deducted_pence - ni_deducted_pence -
    pension_deducted_pence - other_deductions_pence
  ) stored,
  published boolean not null default true,
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  check (period_end >= period_start),
  check (pay_date >= period_end),
  check (
    gross_pay_pence >= tax_deducted_pence + ni_deducted_pence +
    pension_deducted_pence + other_deductions_pence
  ),
  foreign key (employee_id, pub_id)
    references public.portal_employees(id, pub_id) on delete cascade
);

create index portal_shifts_employee_date_idx
  on public.portal_shifts (employee_id, shift_date);
create index portal_payslips_employee_date_idx
  on public.portal_payslips (employee_id, pay_date desc);

create or replace function public.can_manage_employee_portal(p_pub_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.can_access_pub(p_pub_id, array['manager', 'payroll']);
$$;

create or replace function public.can_access_employee_portal(
  p_employee_id uuid,
  p_pub_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.portal_employees as employee
    where employee.id = p_employee_id
      and employee.pub_id = p_pub_id
      and (
        employee.auth_user_id = (select auth.uid())
        or public.can_manage_employee_portal(employee.pub_id)
      )
  );
$$;

create or replace function public.claim_employee_portal_access()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_email text;
  v_employee_id uuid;
begin
  if v_user_id is null then
    raise exception 'Sign in before linking an employee account.';
  end if;

  select lower(u.email)
    into v_email
    from auth.users as u
   where u.id = v_user_id
     and u.email_confirmed_at is not null;

  if v_email is null then
    raise exception 'Confirm your account email before accessing the employee portal.';
  end if;

  update public.portal_employees
     set auth_user_id = v_user_id
   where lower(work_email) = v_email
     and (auth_user_id is null or auth_user_id = v_user_id)
  returning id into v_employee_id;

  if v_employee_id is null then
    raise exception 'No unlinked employee record matches this verified email. Ask your manager to check the work email on your employee profile.';
  end if;
  return v_employee_id;
end;
$$;

revoke all on function public.can_manage_employee_portal(uuid) from public, anon;
revoke all on function public.can_access_employee_portal(uuid, uuid) from public, anon;
revoke all on function public.claim_employee_portal_access() from public, anon;
grant execute on function public.can_manage_employee_portal(uuid) to authenticated;
grant execute on function public.can_access_employee_portal(uuid, uuid) to authenticated;
grant execute on function public.claim_employee_portal_access() to authenticated;

alter table public.portal_employees enable row level security;
alter table public.portal_shifts enable row level security;
alter table public.portal_payslips enable row level security;

revoke all on table public.portal_employees, public.portal_shifts, public.portal_payslips
  from public, anon;
grant select, insert, update, delete on table
  public.portal_employees, public.portal_shifts, public.portal_payslips
  to authenticated;

create policy portal_employees_select_self_or_manager
  on public.portal_employees for select to authenticated
  using (
    auth_user_id = (select auth.uid())
    or public.can_manage_employee_portal(pub_id)
  );

create policy portal_employees_insert_manager
  on public.portal_employees for insert to authenticated
  with check (
    auth_user_id is null
    and created_by = (select auth.uid())
    and public.can_manage_employee_portal(pub_id)
  );

create policy portal_employees_update_manager
  on public.portal_employees for update to authenticated
  using (public.can_manage_employee_portal(pub_id))
  with check (public.can_manage_employee_portal(pub_id));

create policy portal_employees_delete_manager
  on public.portal_employees for delete to authenticated
  using (public.can_manage_employee_portal(pub_id));

create policy portal_shifts_select_employee_or_manager
  on public.portal_shifts for select to authenticated
  using (
    public.can_access_employee_portal(employee_id, pub_id)
    and (
      published
      or public.can_manage_employee_portal(pub_id)
    )
  );

create policy portal_shifts_insert_manager
  on public.portal_shifts for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and public.can_manage_employee_portal(pub_id)
  );

create policy portal_shifts_update_manager
  on public.portal_shifts for update to authenticated
  using (public.can_manage_employee_portal(pub_id))
  with check (public.can_manage_employee_portal(pub_id));

create policy portal_shifts_delete_manager
  on public.portal_shifts for delete to authenticated
  using (public.can_manage_employee_portal(pub_id));

create policy portal_payslips_select_employee_or_manager
  on public.portal_payslips for select to authenticated
  using (
    published
    and public.can_access_employee_portal(employee_id, pub_id)
  );

create policy portal_payslips_insert_manager
  on public.portal_payslips for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and public.can_manage_employee_portal(pub_id)
  );

create policy portal_payslips_update_manager
  on public.portal_payslips for update to authenticated
  using (public.can_manage_employee_portal(pub_id))
  with check (public.can_manage_employee_portal(pub_id));

create policy portal_payslips_delete_manager
  on public.portal_payslips for delete to authenticated
  using (public.can_manage_employee_portal(pub_id));
