begin;

select plan(3);

select ok(
  (select relrowsecurity from pg_class where oid = 'public.hmrc_oauth_tokens'::regclass),
  'HMRC token table has row-level security enabled'
);
select is(
  (
    select count(*)::integer
    from pg_policies
    where schemaname = 'public'
      and tablename = 'hmrc_oauth_tokens'
  ),
  0,
  'HMRC tokens have no end-user RLS policies'
);
select ok(
  not has_table_privilege('authenticated', 'public.hmrc_oauth_tokens', 'select'),
  'authenticated clients cannot directly read HMRC tokens'
);

select * from finish();
rollback;
