create table public.shadow_trial_entries (
  id uuid primary key default gen_random_uuid(),
  pub_id uuid not null references public.pubs(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete restrict,
  reference text not null check (reference ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$'),
  entry_date date not null,
  category text not null check (
    category in ('Bar sales', 'Food sales', 'Stock', 'Utilities', 'Supplies', 'Other')
  ),
  entry_type text not null check (entry_type in ('income', 'expense')),
  payment_method text not null check (
    payment_method in ('Cash', 'Card', 'Bank transfer', 'Other')
  ),
  workspace_amount_pence bigint not null check (workspace_amount_pence >= 0),
  other_tool_amount_pence bigint check (
    other_tool_amount_pence is null or other_tool_amount_pence >= 0
  ),
  created_at timestamptz not null default now()
);

create table public.shadow_trial_feedback (
  id uuid primary key default gen_random_uuid(),
  pub_id uuid not null references public.pubs(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete restrict,
  area text not null check (
    area in ('Navigation', 'Cash entry', 'Card entry', 'Categories', 'Comparing totals', 'Other workflow')
  ),
  outcome text not null check (
    outcome in ('Worked as expected', 'Was confusing', 'Missing a step', 'Something went wrong')
  ),
  ease smallint not null check (ease between 1 and 5),
  created_at timestamptz not null default now()
);

create table public.shadow_vat_transactions (
  id uuid primary key default gen_random_uuid(),
  pub_id uuid not null references public.pubs(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete restrict,
  transaction_id text not null check (
    transaction_id ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$'
  ),
  tax_point_date date not null,
  kind text not null check (
    kind in ('sale', 'purchase', 'eu-acquisition', 'eu-dispatch', 'outside-scope')
  ),
  amount_pence bigint not null,
  amount_basis text not null check (amount_basis in ('gross', 'net')),
  vat_rate_basis_points integer not null check (vat_rate_basis_points between 0 and 10000),
  outside_scope_box text check (
    outside_scope_box is null or outside_scope_box in ('box6', 'box7', 'exclude')
  ),
  recoverable_vat_basis_points integer check (
    recoverable_vat_basis_points between 0 and 10000
  ),
  created_at timestamptz not null default now(),
  check (
    (kind = 'outside-scope' and outside_scope_box is not null)
    or (kind <> 'outside-scope' and outside_scope_box is null)
  ),
  check (
    (kind in ('purchase', 'eu-acquisition') and recoverable_vat_basis_points is not null)
    or (kind not in ('purchase', 'eu-acquisition') and recoverable_vat_basis_points is null)
  ),
  check (
    (kind in ('eu-dispatch', 'outside-scope') and vat_rate_basis_points = 0)
    or kind not in ('eu-dispatch', 'outside-scope')
  )
);

create table public.hmrc_oauth_states (
  state_hash text primary key check (char_length(state_hash) = 64),
  pub_id uuid not null references public.pubs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  service_area text not null check (service_area in ('vat', 'paye')),
  pkce_verifier text not null check (char_length(pkce_verifier) between 43 and 128),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index shadow_trial_entries_pub_date_idx
  on public.shadow_trial_entries(pub_id, entry_date);
create unique index shadow_trial_entries_pub_reference_lower_unique_idx
  on public.shadow_trial_entries(pub_id, lower(reference));
create index shadow_trial_feedback_pub_created_idx
  on public.shadow_trial_feedback(pub_id, created_at desc);
create index shadow_vat_transactions_pub_date_idx
  on public.shadow_vat_transactions(pub_id, tax_point_date);
create unique index shadow_vat_transactions_pub_id_lower_unique_idx
  on public.shadow_vat_transactions(pub_id, lower(transaction_id));

alter table public.shadow_trial_entries enable row level security;
alter table public.shadow_trial_feedback enable row level security;
alter table public.shadow_vat_transactions enable row level security;
alter table public.hmrc_oauth_states enable row level security;

revoke all on table
  public.shadow_trial_entries,
  public.shadow_trial_feedback,
  public.shadow_vat_transactions,
  public.hmrc_oauth_states
from public, anon;
grant select, insert, delete on table
  public.shadow_trial_entries,
  public.shadow_trial_feedback,
  public.shadow_vat_transactions
to authenticated;
grant select, insert, update, delete on table public.hmrc_oauth_states to service_role;

create policy shadow_trial_entries_select_pub
  on public.shadow_trial_entries for select to authenticated
  using (public.can_access_pub(pub_id, array['manager', 'finance']));
create policy shadow_trial_entries_insert_pub
  on public.shadow_trial_entries for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and public.can_access_pub(pub_id, array['manager', 'finance'])
  );
create policy shadow_trial_entries_delete_pub
  on public.shadow_trial_entries for delete to authenticated
  using (public.can_access_pub(pub_id, array['owner', 'admin', 'manager', 'finance']));

create policy shadow_trial_feedback_select_pub
  on public.shadow_trial_feedback for select to authenticated
  using (public.can_access_pub(pub_id, array['manager', 'finance']));
create policy shadow_trial_feedback_insert_pub
  on public.shadow_trial_feedback for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and public.can_access_pub(pub_id, array['manager', 'finance'])
  );
create policy shadow_trial_feedback_delete_pub
  on public.shadow_trial_feedback for delete to authenticated
  using (public.can_access_pub(pub_id, array['owner', 'admin', 'manager', 'finance']));

create policy shadow_vat_transactions_select_pub
  on public.shadow_vat_transactions for select to authenticated
  using (public.can_access_pub(pub_id, array['manager', 'finance']));
create policy shadow_vat_transactions_insert_pub
  on public.shadow_vat_transactions for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and public.can_access_pub(pub_id, array['manager', 'finance'])
  );
create policy shadow_vat_transactions_delete_pub
  on public.shadow_vat_transactions for delete to authenticated
  using (public.can_access_pub(pub_id, array['owner', 'admin', 'manager', 'finance']));

comment on table public.shadow_trial_entries is
  'Anonymised comparison trial entries only; not the authoritative accounting ledger.';
comment on table public.shadow_trial_feedback is
  'Structured feedback for an anonymised product trial; do not store free-text personal data.';
comment on table public.shadow_vat_transactions is
  'Pub-scoped shadow VAT inputs for the explicitly limited standard VAT calculator.';
comment on table public.hmrc_oauth_states is
  'Short-lived, single-use OAuth state hashes accessible only to the trusted Edge Function service role.';
