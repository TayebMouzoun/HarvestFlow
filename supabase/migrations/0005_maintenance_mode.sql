-- ============================================================================
-- HarvestFlow - Administrator-Controlled Maintenance Mode
-- Safe, idempotent migration. Run in Supabase SQL Editor after 0001-0004.
-- ============================================================================

-- 1. Store maintenance state centrally on the singleton app_settings row
alter table public.app_settings
  add column if not exists maintenance_mode boolean not null default false,
  add column if not exists maintenance_enabled_at timestamptz,
  add column if not exists maintenance_enabled_by uuid references public.profiles(id);

insert into public.app_settings (
  singleton,
  harvest_reminder_interval_minutes,
  transport_prep_alert_threshold_pct,
  maintenance_mode
)
values (true, 60, 70, false)
on conflict (singleton) do nothing;

-- 2. Central helper to query maintenance state safely inside RLS / triggers / RPCs
create or replace function public.is_maintenance_mode()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select coalesce(
    (select maintenance_mode from public.app_settings where singleton = true),
    false
  );
$$;

-- 3. Database-level enforcement trigger blocking all non-admin business mutations
-- Applies to all operational & configuration tables even for existing sessions or direct DML.
-- Preserves trusted backend service_role / postgres tasks and Administrator operations.
create or replace function public.fn_enforce_maintenance_mode()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_jwt_role text := coalesce(current_setting('request.jwt.claim.role', true), '');
  v_uid uuid := auth.uid();
  v_user_role public.user_role;
begin
  -- Always permit trusted backend jobs / Edge Functions
  if v_jwt_role = 'service_role'
    or (v_uid is null and session_user in ('postgres', 'supabase_admin')) then
    return null;
  end if;

  if public.is_maintenance_mode() then
    if v_uid is null then
      raise exception 'MAINTENANCE_MODE_ACTIVE: System is currently under maintenance';
    end if;

    select role
    into v_user_role
    from public.profiles
    where id = v_uid and is_active = true;

    if v_user_role is distinct from 'admin' then
      raise exception 'MAINTENANCE_MODE_ACTIVE: System is currently under maintenance. Only administrators may perform changes.';
    end if;
  end if;

  return null;
end;
$$;

do $$
declare
  v_table text;
  v_guarded_tables text[] := array[
    'orders',
    'farm_allocations',
    'harvest_progress_events',
    'farms',
    'harvest_progress_steps',
    'app_settings',
    'notifications',
    'notification_reads',
    'order_events'
  ];
begin
  foreach v_table in array v_guarded_tables
  loop
    execute format(
      'drop trigger if exists trg_00_enforce_maintenance_mode on public.%I',
      v_table
    );
    execute format(
      'create trigger trg_00_enforce_maintenance_mode
       before insert or update or delete on public.%I
       for each statement execute function public.fn_enforce_maintenance_mode()',
      v_table
    );
  end loop;
end $$;

-- 4. Administrator-only RPC to toggle Maintenance Mode
create or replace function public.rpc_admin_set_maintenance_mode(p_enabled boolean)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_profile public.profiles;
  v_next boolean := coalesce(p_enabled, false);
begin
  select * into v_profile
  from public.profiles
  where id = auth.uid() and is_active = true;

  if v_profile.id is null or v_profile.role <> 'admin' then
    raise exception 'Unauthorized: active Admin role required';
  end if;

  insert into public.app_settings (singleton)
  values (true)
  on conflict (singleton) do nothing;

  update public.app_settings
  set
    maintenance_mode = v_next,
    maintenance_enabled_at = case when v_next then now() else null end,
    maintenance_enabled_by = case when v_next then v_profile.id else null end,
    updated_by = v_profile.id,
    updated_at = now()
  where singleton = true;

  insert into public.order_events (
    actor_id,
    actor_name,
    actor_role,
    action_key,
    params
  )
  values (
    v_profile.id,
    v_profile.full_name,
    v_profile.role,
    case
      when v_next then 'history.actions.admin_maintenance_enabled'
      else 'history.actions.admin_maintenance_disabled'
    end,
    '{}'::jsonb
  );

  return v_next;
end;
$$;

-- 5. Least-privilege function permissions
revoke all on function public.is_maintenance_mode() from public, anon;
grant execute on function public.is_maintenance_mode() to authenticated, service_role;

revoke all on function public.fn_enforce_maintenance_mode() from public, anon, authenticated;

revoke all on function public.rpc_admin_set_maintenance_mode(boolean) from public, anon, authenticated;
grant execute on function public.rpc_admin_set_maintenance_mode(boolean) to authenticated;

-- 6. Ensure app_settings remains in supabase_realtime for instant propagation
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'app_settings'
    ) then
    alter publication supabase_realtime add table public.app_settings;
  end if;
end $$;
