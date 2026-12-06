begin;

select plan(6);

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at
)
values
  (
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated', 'trial-a@example.invalid', '',
    now(), now(), now()
  ),
  (
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated', 'trial-b@example.invalid', '',
    now(), now(), now()
  )
on conflict (id) do nothing;

insert into public.organizations (id, name, created_by)
values (
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  'Trial test group',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
);

insert into public.pubs (id, organization_id, legal_name)
values
  (
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    'Trial Pub A Ltd'
  ),
  (
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    'Trial Pub B Ltd'
  );

insert into public.pub_memberships (pub_id, user_id, role)
values
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'owner'),
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'owner');

insert into public.shadow_trial_entries (
  pub_id, created_by, reference, entry_date, category, entry_type, payment_method,
  workspace_amount_pence, other_tool_amount_pence
)
values
  (
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'TRIAL-A', '2026-06-01', 'Bar sales', 'income', 'Cash', 10000, 10000
  ),
  (
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'TRIAL-B', '2026-06-01', 'Bar sales', 'income', 'Card', 20000, 20000
  );

insert into public.shadow_trial_feedback (pub_id, created_by, area, outcome, ease)
values
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Navigation', 'Worked as expected', 5),
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Navigation', 'Was confusing', 2);

insert into public.shadow_vat_transactions (
  pub_id, created_by, transaction_id, tax_point_date, kind, amount_pence,
  amount_basis, vat_rate_basis_points, outside_scope_box, recoverable_vat_basis_points
)
values
  (
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'VAT-A', '2026-06-01', 'sale', 12000, 'gross', 2000, null, null
  ),
  (
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'VAT-B', '2026-06-01', 'sale', 24000, 'gross', 2000, null, null
  );

set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);

select is((select count(*)::integer from public.shadow_trial_entries), 1, 'trial finance entries are pub isolated');
select is((select count(*)::integer from public.shadow_trial_feedback), 1, 'trial feedback is pub isolated');
select is((select count(*)::integer from public.shadow_vat_transactions), 1, 'VAT inputs are pub isolated');
select throws_ok(
  $$insert into public.shadow_trial_entries (
      pub_id, created_by, reference, entry_date, category, entry_type,
      payment_method, workspace_amount_pence
    ) values (
      'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'CROSS-PUB', '2026-06-01', 'Bar sales', 'income', 'Cash', 100
    )$$,
  '42501',
  null,
  'a pub user cannot write trial entries to another pub'
);
select throws_ok(
  $$select count(*) from public.hmrc_oauth_states$$,
  '42501',
  null,
  'end users cannot read short-lived HMRC OAuth state'
);
select ok(
  not public.can_access_pub(
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    array['manager', 'finance']
  ),
  'a pub user cannot authorize a different pub'
);

select * from finish();
rollback;
