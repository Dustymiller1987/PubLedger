begin;

select plan(25);

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at
)
values
  (
    '56565656-5656-4656-8656-565656565656',
    '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated', 'portal-owner-a@example.invalid', '',
    now(), now(), now()
  ),
  (
    '78787878-7878-4878-8878-787878787878',
    '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated', 'portal-owner-b@example.invalid', '',
    now(), now(), now()
  ),
  (
    '90909090-9090-4090-8090-909090909090',
    '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated', 'staff-a@example.invalid', '',
    now(), now(), now()
  ),
  (
    'abababab-abab-4bab-8bab-abababababab',
    '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated', 'staff-b@example.invalid', '',
    now(), now(), now()
  )
on conflict (id) do nothing;

set local role authenticated;
select set_config('request.jwt.claim.sub', '56565656-5656-4656-8656-565656565656', true);
select isnt(public.create_pub_workspace('Portal Pub A Ltd'), null::uuid, 'manager A creates a pub');

select set_config('request.jwt.claim.sub', '78787878-7878-4878-8878-787878787878', true);
select isnt(public.create_pub_workspace('Portal Pub B Ltd'), null::uuid, 'manager B creates a separate pub');

select set_config('request.jwt.claim.sub', '56565656-5656-4656-8656-565656565656', true);
insert into public.portal_employees (
  id, pub_id, full_name, work_email, job_title, created_by
)
select
  '11111111-1111-4111-8111-111111111111',
  id,
  'Staff A',
  'staff-a@example.invalid',
  'Server',
  auth.uid()
from public.pubs
where legal_name = 'Portal Pub A Ltd';
select is((select count(*)::integer from public.portal_employees), 1, 'manager A creates a staff record');

select set_config('request.jwt.claim.sub', '78787878-7878-4878-8878-787878787878', true);
insert into public.portal_employees (
  id, pub_id, full_name, work_email, job_title, created_by
)
select
  '22222222-2222-4222-8222-222222222222',
  id,
  'Staff B',
  'staff-b@example.invalid',
  'Cook',
  auth.uid()
from public.pubs
where legal_name = 'Portal Pub B Ltd';
insert into public.portal_shifts (
  pub_id, employee_id, shift_date, starts_at, ends_at, created_by
)
select id, '22222222-2222-4222-8222-222222222222', current_date + 1, '10:00', '18:00', auth.uid()
from public.pubs where legal_name = 'Portal Pub B Ltd';
insert into public.portal_payslips (
  pub_id, employee_id, period_start, period_end, pay_date, gross_pay_pence, created_by
)
select id, '22222222-2222-4222-8222-222222222222', current_date - 14, current_date - 1,
       current_date, 100000, auth.uid()
from public.pubs where legal_name = 'Portal Pub B Ltd';

select set_config('request.jwt.claim.sub', '56565656-5656-4656-8656-565656565656', true);
insert into public.portal_shifts (
  pub_id, employee_id, shift_date, starts_at, ends_at, actual_hours, created_by
)
select id, '11111111-1111-4111-8111-111111111111', current_date - 1, '10:00', '18:00', 7.5, auth.uid()
from public.pubs where legal_name = 'Portal Pub A Ltd';
insert into public.portal_payslips (
  pub_id, employee_id, period_start, period_end, pay_date,
  gross_pay_pence, tax_deducted_pence, created_by
)
select id, '11111111-1111-4111-8111-111111111111', current_date - 14, current_date - 1,
       current_date, 100000, 10000, auth.uid()
from public.pubs where legal_name = 'Portal Pub A Ltd';

select set_config('request.jwt.claim.sub', '90909090-9090-4090-8090-909090909090', true);
select is(
  public.claim_employee_portal_access(),
  '11111111-1111-4111-8111-111111111111'::uuid,
  'verified work email links the employee to the matching record'
);
select is((select count(*)::integer from public.portal_employees), 1, 'employee sees only their own profile');
select is((select count(*)::integer from public.portal_shifts), 1, 'employee sees only their own shifts');
select is((select count(*)::integer from public.portal_payslips), 1, 'employee sees only their own published payslips');
update public.portal_shifts
   set actual_hours = 12
 where employee_id = '11111111-1111-4111-8111-111111111111';
select is(
  (select actual_hours from public.portal_shifts where employee_id = '11111111-1111-4111-8111-111111111111'),
  7.5::numeric,
  'employee cannot directly change company-approved hours'
);
select is(
  public.submit_employee_hours(
    (select id from public.portal_shifts where employee_id = '11111111-1111-4111-8111-111111111111'),
    8.5
  ),
  true,
  'employee can submit worked hours for company review'
);
select is(
  (select actual_hours from public.portal_shifts where employee_id = '11111111-1111-4111-8111-111111111111'),
  7.5::numeric,
  'employee report does not change company-approved hours'
);
select is(
  (select employee_reported_hours from public.portal_shifts where employee_id = '11111111-1111-4111-8111-111111111111'),
  8.5::numeric,
  'employee report is stored separately from approved hours'
);

select set_config('request.jwt.claim.sub', '56565656-5656-4656-8656-565656565656', true);
update public.portal_shifts
   set actual_hours = employee_reported_hours,
       employee_reported_hours = null,
       hours_submitted_at = null
 where employee_id = '11111111-1111-4111-8111-111111111111';
select is(
  (select actual_hours from public.portal_shifts where employee_id = '11111111-1111-4111-8111-111111111111'),
  8.5::numeric,
  'company can approve the employee-reported hours'
);
select is(
  (select employee_reported_hours from public.portal_shifts where employee_id = '11111111-1111-4111-8111-111111111111'),
  null::numeric,
  'company approval clears the pending report'
);
update public.portal_employees
   set is_active = false
 where id = '11111111-1111-4111-8111-111111111111';
select is((select count(*)::integer from public.portal_employees), 1, 'manager sees staff in their own pub');
select is((select count(*)::integer from public.portal_shifts), 1, 'manager sees shifts in their own pub');
select is((select count(*)::integer from public.portal_payslips), 1, 'manager sees payslips in their own pub');

select set_config('request.jwt.claim.sub', '90909090-9090-4090-8090-909090909090', true);
select is((select count(*)::integer from public.portal_employees), 0, 'archived employee cannot see their profile');
select is((select count(*)::integer from public.portal_shifts), 0, 'archived employee cannot see their shifts');
select is((select count(*)::integer from public.portal_payslips), 0, 'archived employee cannot see their payslips');

select set_config('request.jwt.claim.sub', '56565656-5656-4656-8656-565656565656', true);
update public.portal_employees
   set is_active = true
 where id = '11111111-1111-4111-8111-111111111111';
select set_config('request.jwt.claim.sub', '90909090-9090-4090-8090-909090909090', true);
select is((select count(*)::integer from public.portal_employees), 1, 'restored employee can see their profile');
select is((select count(*)::integer from public.portal_shifts), 1, 'restored employee can see retained shifts');
select is((select count(*)::integer from public.portal_payslips), 1, 'restored employee can see retained payslips');

select set_config('request.jwt.claim.sub', '78787878-7878-4878-8878-787878787878', true);
select is((select count(*)::integer from public.portal_employees), 1, 'second manager cannot see first pub staff');
select is((select count(*)::integer from public.portal_shifts), 1, 'second manager cannot see first pub shifts');
select is((select count(*)::integer from public.portal_payslips), 1, 'second manager cannot see first pub payslips');

select * from finish();
rollback;
