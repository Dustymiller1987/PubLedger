alter table public.portal_employees
  add column is_active boolean not null default true;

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
        public.can_manage_employee_portal(employee.pub_id)
        or (
          employee.is_active
          and employee.auth_user_id = (select auth.uid())
        )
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
     and is_active
     and (auth_user_id is null or auth_user_id = v_user_id)
  returning id into v_employee_id;

  if v_employee_id is null then
    raise exception 'No active, unlinked employee record matches this verified email. Ask your manager to check your employee profile.';
  end if;
  return v_employee_id;
end;
$$;

drop policy portal_employees_select_self_or_manager on public.portal_employees;
create policy portal_employees_select_self_or_manager
  on public.portal_employees for select to authenticated
  using (
    (auth_user_id = (select auth.uid()) and is_active)
    or public.can_manage_employee_portal(pub_id)
  );
