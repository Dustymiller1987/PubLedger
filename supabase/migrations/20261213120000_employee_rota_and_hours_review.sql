alter table public.portal_shifts
  add column employee_reported_hours numeric(6, 2)
    check (employee_reported_hours is null or employee_reported_hours between 0 and 24),
  add column hours_submitted_at timestamptz;

alter table public.portal_shifts
  add constraint portal_shifts_hours_report_consistency_check
  check ((employee_reported_hours is null) = (hours_submitted_at is null));

create or replace function public.submit_employee_hours(
  p_shift_id uuid,
  p_actual_hours numeric
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_updated_shift_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Sign in before submitting worked hours.';
  end if;

  if p_actual_hours is null or p_actual_hours < 0 or p_actual_hours > 24 then
    raise exception 'Worked hours must be between 0 and 24.';
  end if;

  update public.portal_shifts as shift
     set employee_reported_hours = p_actual_hours,
         hours_submitted_at = pg_catalog.now()
   where shift.id = p_shift_id
     and shift.published
     and shift.shift_date <= current_date
     and exists (
       select 1
       from public.portal_employees as employee
       where employee.id = shift.employee_id
         and employee.pub_id = shift.pub_id
         and employee.auth_user_id = auth.uid()
         and employee.is_active
     )
  returning shift.id into v_updated_shift_id;

  if v_updated_shift_id is null then
    raise exception 'No completed published shift belonging to your active employee account was found.';
  end if;
  return true;
end;
$$;

revoke all on function public.submit_employee_hours(uuid, numeric) from public, anon;
grant execute on function public.submit_employee_hours(uuid, numeric) to authenticated;
