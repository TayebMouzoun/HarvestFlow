-- ============================================================================
-- HarvestFlow - Order Comments / Notes Thread
-- Safe, idempotent migration. Run in Supabase SQL Editor after 0001-0006.
-- ============================================================================

create table if not exists public.order_comments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  author_id uuid references public.profiles(id) on delete set null,
  author_name text not null,
  author_role public.user_role not null,
  body text not null check (length(trim(body)) > 0 and length(trim(body)) <= 1000),
  created_at timestamptz not null default now()
);

create index if not exists idx_order_comments_order
  on public.order_comments (order_id, created_at asc);

alter table public.order_comments enable row level security;

drop policy if exists "order_comments_select" on public.order_comments;
create policy "order_comments_select" on public.order_comments
for select to authenticated using (public.is_active_user());

-- Protect order_comments with Maintenance Mode database trigger (if installed)
do $$
begin
  if exists (
    select 1 from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'fn_enforce_maintenance_mode'
  ) then
    drop trigger if exists trg_00_enforce_maintenance_mode on public.order_comments;
    create trigger trg_00_enforce_maintenance_mode
    before insert or update or delete on public.order_comments
    for each statement execute function public.fn_enforce_maintenance_mode();
  end if;
end $$;

-- Add order_comments to supabase_realtime
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'order_comments'
    ) then
    alter publication supabase_realtime add table public.order_comments;
  end if;
end $$;

-- Add comment RPC (all active operational roles + Admin; read-only Viewer excluded)
create or replace function public.rpc_add_order_comment(
  p_order_id uuid,
  p_body text
)
returns public.order_comments
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_profile public.profiles;
  v_order public.orders;
  v_clean_body text;
  v_comment public.order_comments;
begin
  select * into v_profile from public.profiles where id = auth.uid() and is_active = true;
  if v_profile.id is null or v_profile.role::text = 'viewer' then
    raise exception 'Unauthorized: active operational or Admin role required';
  end if;

  v_clean_body := trim(coalesce(p_body, ''));
  if length(v_clean_body) = 0 then
    raise exception 'Comment cannot be empty';
  end if;
  if length(v_clean_body) > 1000 then
    raise exception 'Comment exceeds maximum length (1000 characters)';
  end if;

  select * into v_order from public.orders where id = p_order_id;
  if v_order.id is null then
    raise exception 'Order not found';
  end if;

  insert into public.order_comments (
    order_id, author_id, author_name, author_role, body
  )
  values (
    v_order.id, v_profile.id, v_profile.full_name, v_profile.role, v_clean_body
  )
  returning * into v_comment;

  return v_comment;
end;
$$;

revoke all on function public.rpc_add_order_comment(uuid, text) from public, anon, authenticated;
grant execute on function public.rpc_add_order_comment(uuid, text) to authenticated;

grant select on public.order_comments to authenticated, service_role;

notify pgrst, 'reload schema';
