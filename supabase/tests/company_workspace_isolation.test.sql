begin;

select plan(9);

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at
)
values
  (
    '12121212-1212-4212-8212-121212121212',
    '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated', 'workspace-a@example.invalid', '',
    now(), now(), now()
  ),
  (
    '34343434-3434-4434-8434-343434343434',
    '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated', 'workspace-b@example.invalid', '',
    now(), now(), now()
  )
on conflict (id) do nothing;

set local role authenticated;
select set_config('request.jwt.claim.sub', '12121212-1212-4212-8212-121212121212', true);

select isnt(
  public.create_pub_workspace(
    'Workspace Pub A Ltd',
    p_trading_name => 'Pub A',
    p_business_address => '1 Example Street',
    p_invoice_brand_color => '#123456'
  ),
  null::uuid,
  'an authenticated user can create a pub workspace'
);
select is(
  (select count(*)::integer from public.pub_memberships where role = 'owner'),
  1,
  'workspace creator is assigned the owner role'
);
select is(
  (select contact_email from public.pub_document_settings limit 1),
  '',
  'new pub receives document settings'
);
select is(
  public.update_pub_document_profile(
    (select id from public.pubs limit 1),
    'Workspace Pub A Ltd',
    null,
    null,
    'Pub A',
    '1 Example Street',
    'team@example.invalid',
    '',
    '',
    'CATER',
    true,
    'modern',
    '#654321',
    'classic',
    '#123456'
  ),
  true,
  'owner can update company details and document design'
);
select is(
  (select contact_email from public.pub_document_settings limit 1),
  'team@example.invalid',
  'profile update persists contact details'
);
select throws_ok(
  $$select public.create_pub_workspace('Second Workspace Ltd')$$,
  'P0001',
  'This account already has a pub workspace. Ask an owner to grant access to another pub.',
  'account cannot create a second workspace through initial setup'
);

select set_config('request.jwt.claim.sub', '34343434-3434-4434-8434-343434343434', true);
select isnt(
  public.create_pub_workspace('Workspace Pub B Ltd'),
  null::uuid,
  'a second authenticated user can create a separate workspace'
);
select is(
  (select count(*)::integer from public.pubs),
  1,
  'each account sees only its own pub'
);

select set_config('request.jwt.claim.sub', '12121212-1212-4212-8212-121212121212', true);
select is(
  (select count(*)::integer from public.pub_document_settings),
  1,
  'company document settings are isolated by pub membership'
);

select * from finish();
rollback;
