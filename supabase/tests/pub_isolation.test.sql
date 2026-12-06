begin;

select plan(12);

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at
)
values
  (
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated', 'pub-a@example.invalid', '',
    now(), now(), now()
  ),
  (
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated', 'pub-b@example.invalid', '',
    now(), now(), now()
  )
on conflict (id) do nothing;

insert into public.organizations (id, name, created_by)
values (
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  'Test group',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
);

insert into public.pubs (id, organization_id, legal_name, vat_registration_number, paye_reference)
values
  (
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    'Test pub A Ltd',
    'GB111111111',
    '111/AA11111'
  ),
  (
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    'Test pub B Ltd',
    'GB222222222',
    '222/BB22222'
  );

insert into public.pub_memberships (pub_id, user_id, role)
values
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'owner'),
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'owner');

insert into public.organization_members (organization_id, user_id, role)
values (
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  'admin'
);

insert into public.venues (id, organization_id, pub_id, name)
values
  (
    '11111111-1111-4111-8111-111111111111',
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    'Test venue A'
  ),
  (
    '22222222-2222-4222-8222-222222222222',
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    'Test venue B'
  );

insert into public.finance_entries (
  id, organization_id, pub_id, venue_id, entry_date, description, category,
  entry_type, amount, created_by
)
values
  (
    '33333333-3333-4333-8333-333333333333',
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    '11111111-1111-4111-8111-111111111111',
    '2026-04-06', 'Pub A test income', 'Sales', 'income', 100.00,
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  ),
  (
    '44444444-4444-4444-8444-444444444444',
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    '22222222-2222-4222-8222-222222222222',
    '2026-04-06', 'Pub B test income', 'Sales', 'income', 200.00,
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  );

insert into public.employees (
  id, organization_id, pub_id, venue_id, full_name, created_by
)
values
  (
    '55555555-5555-4555-8555-555555555555',
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    '11111111-1111-4111-8111-111111111111',
    'Test employee A',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  ),
  (
    '66666666-6666-4666-8666-666666666666',
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    '22222222-2222-4222-8222-222222222222',
    'Test employee B',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  );

insert into public.payroll_records (
  id, organization_id, pub_id, venue_id, employee_id, pay_period, pay_date,
  gross_pay, created_by
)
values
  (
    '77777777-7777-4777-8777-777777777777',
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    '11111111-1111-4111-8111-111111111111',
    '55555555-5555-4555-8555-555555555555',
    '2026-04-06 to 2026-04-12', '2026-04-13', 100.00,
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  ),
  (
    '88888888-8888-4888-8888-888888888888',
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    '22222222-2222-4222-8222-222222222222',
    '66666666-6666-4666-8666-666666666666',
    '2026-04-06 to 2026-04-12', '2026-04-13', 200.00,
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  );

insert into public.documents (
  id, organization_id, pub_id, venue_id, finance_entry_id, document_type,
  storage_path, mime_type, size_bytes, created_by
)
values
  (
    '99999999-9999-4999-8999-999999999999',
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    '11111111-1111-4111-8111-111111111111',
    '33333333-3333-4333-8333-333333333333',
    'receipt',
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd/11111111-1111-4111-8111-111111111111/receipt-a.pdf',
    'application/pdf', 100, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  ),
  (
    'aaaaaaaa-1111-4111-8111-aaaaaaaa1111',
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    '22222222-2222-4222-8222-222222222222',
    '44444444-4444-4444-8444-444444444444',
    'receipt',
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee/22222222-2222-4222-8222-222222222222/receipt-b.pdf',
    'application/pdf', 100, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  );

set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);

select is((select count(*)::integer from public.pubs), 1, 'user sees only their pub');
select is((select count(*)::integer from public.venues), 1, 'user sees only their pub venues');
select is((select count(*)::integer from public.finance_entries), 1, 'finance entries are pub isolated');
select is((select count(*)::integer from public.employees), 1, 'employees are pub isolated');
select is((select count(*)::integer from public.payroll_records), 1, 'payroll records are pub isolated');
select is((select count(*)::integer from public.documents), 1, 'documents are pub isolated');
select ok(
  not public.can_access_pub_venue(
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    '22222222-2222-4222-8222-222222222222',
    array['manager', 'finance']
  ),
  'pub A user cannot authorize access to pub B venue'
);
select throws_ok(
  $$insert into public.finance_entries (
      organization_id, pub_id, venue_id, entry_date, description, category,
      entry_type, amount, created_by
    ) values (
      'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      '22222222-2222-4222-8222-222222222222',
      '2026-04-06', 'Cross-pub write', 'Sales', 'income', 1.00,
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    )$$,
  '42501',
  null,
  'user cannot insert into another pub'
);
select ok(
  not public.can_access_trial_document_path(
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee/22222222-2222-4222-8222-222222222222/receipt-b.pdf',
    array['manager', 'finance']
  ),
  'storage object path authorization is pub scoped'
);

select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select is((select count(*)::integer from public.pubs), 1, 'organization admin sees only their pub');
select is((select count(*)::integer from public.finance_entries), 1, 'organization admin cannot read another pub finance');
select ok(
  not public.can_access_pub_venue(
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    '11111111-1111-4111-8111-111111111111',
    array['manager', 'finance']
  ),
  'organization admin cannot authorize access to another pub venue'
);

select * from finish();
rollback;
