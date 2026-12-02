-- ============================================================================
-- HarvestFlow - 3-Tier Cascade Fulfillment (Own Farms -> Producteurs -> Purchase)
-- Safe, idempotent migration. Run in Supabase SQL Editor after 0001-0005.
-- ============================================================================

-- 1. Extend user_role enum with Producer Manager & Purchase Agent
alter type public.user_role add value if not exists 'producer_manager';
alter type public.user_role add value if not exists 'purchase_agent';

-- 2. Classify farms into Company-Owned ('own') vs Rented/Partner ('producer')
alter table public.farms
  add column if not exists farm_type text not null default 'own';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'farms_farm_type_check' and conrelid = 'public.farms'::regclass
  ) then
    alter table public.farms
      add constraint farms_farm_type_check check (farm_type in ('own', 'producer'));
  end if;
end $$;

-- 3. Track cascade forwarding & independent tier start on orders
alter table public.orders
  add column if not exists forwarded_to_producer_kg integer not null default 0,
  add column if not exists producer_forwarded_at timestamptz,
  add column if not exists producer_forwarded_by uuid references public.profiles(id),
  add column if not exists producer_forwarded_by_name text,
  add column if not exists forwarded_to_purchase_kg integer not null default 0,
  add column if not exists purchase_forwarded_at timestamptz,
  add column if not exists purchase_forwarded_by uuid references public.profiles(id),
  add column if not exists purchase_forwarded_by_name text,
  add column if not exists producer_harvest_started_at timestamptz,
  add column if not exists shortfall_flagged boolean not null default false,
  add column if not exists shortfall_note text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'orders_forwarded_to_producer_kg_check' and conrelid = 'public.orders'::regclass
  ) then
    alter table public.orders
      add constraint orders_forwarded_to_producer_kg_check check (forwarded_to_producer_kg >= 0);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'orders_forwarded_to_purchase_kg_check' and conrelid = 'public.orders'::regclass
  ) then
    alter table public.orders
      add constraint orders_forwarded_to_purchase_kg_check check (forwarded_to_purchase_kg >= 0);
  end if;
end $$;

-- 4. Tag each farm allocation with its sourcing tier ('own' | 'producer')
alter table public.farm_allocations
  add column if not exists allocation_tier text not null default 'own';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'farm_allocations_tier_check' and conrelid = 'public.farm_allocations'::regclass
  ) then
    alter table public.farm_allocations
      add constraint farm_allocations_tier_check check (allocation_tier in ('own', 'producer'));
  end if;
end $$;

-- 5. External Purchase Orders table (Supplier always delivers direct to Station)
create table if not exists public.purchase_orders (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  supplier_name text not null check (length(trim(supplier_name)) > 0),
  quantity_kg integer not null check (quantity_kg > 0),
  notes text,
  status text not null default 'sourcing'
    check (status in ('sourcing', 'dispatched_to_station', 'received')),
  created_by uuid not null references public.profiles(id),
  created_by_name text not null,
  created_at timestamptz not null default now(),
  dispatched_at timestamptz,
  dispatched_by uuid references public.profiles(id),
  dispatched_by_name text,
  received_done boolean not null default false,
  received_at timestamptz,
  received_by uuid references public.profiles(id),
  received_by_name text
);

create index if not exists idx_purchase_orders_order on public.purchase_orders (order_id);

alter table public.purchase_orders enable row level security;

drop policy if exists "purchase_orders_select" on public.purchase_orders;
create policy "purchase_orders_select" on public.purchase_orders
for select to authenticated using (public.is_active_user());

-- Protect purchase_orders with Maintenance Mode database trigger (if fn_enforce_maintenance_mode exists)
do $$
begin
  if exists (
    select 1 from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'fn_enforce_maintenance_mode'
  ) then
    drop trigger if exists trg_00_enforce_maintenance_mode on public.purchase_orders;
    create trigger trg_00_enforce_maintenance_mode
    before insert or update or delete on public.purchase_orders
    for each statement execute function public.fn_enforce_maintenance_mode();
  end if;
end $$;

-- Add purchase_orders to supabase_realtime
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'purchase_orders'
    ) then
    alter publication supabase_realtime add table public.purchase_orders;
  end if;
end $$;

-- 6. Unified Order Completion Guard
-- Marks order completed ONLY when 100% of requested kilos are covered across Own + Producer + Purchase
-- AND every farm allocation (100% + pickup + received) and purchase line (received) is finished.
create or replace function public.fn_try_complete_order(
  p_order_id uuid,
  p_actor_id uuid,
  p_actor_name text,
  p_actor_role public.user_role
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_order public.orders;
  v_own_kg integer := 0;
  v_prod_kg integer := 0;
  v_purch_kg integer := 0;
  v_pending_allocs boolean;
  v_pending_purchases boolean;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if v_order.id is null or v_order.status = 'completed' then
    return v_order.status = 'completed';
  end if;

  select
    coalesce(sum(allocated_qty_kg) filter (where allocation_tier = 'own'), 0),
    coalesce(sum(allocated_qty_kg) filter (where allocation_tier = 'producer'), 0)
  into v_own_kg, v_prod_kg
  from public.farm_allocations
  where order_id = p_order_id;

  select coalesce(sum(quantity_kg), 0)
  into v_purch_kg
  from public.purchase_orders
  where order_id = p_order_id;

  -- Every requested kilo must be accounted for across the 3 tiers
  if (v_own_kg + v_prod_kg + v_purch_kg) <> v_order.quantity_kg then
    return false;
  end if;

  select exists(
    select 1 from public.farm_allocations
    where order_id = p_order_id
      and (harvest_status <> 'completed' or not pickup_done or not received_done)
  ) into v_pending_allocs;

  if v_pending_allocs then
    return false;
  end if;

  select exists(
    select 1 from public.purchase_orders
    where order_id = p_order_id and not received_done
  ) into v_pending_purchases;

  if v_pending_purchases then
    return false;
  end if;

  update public.orders
  set status = 'completed', completed_at = now(), updated_at = now()
  where id = p_order_id;

  insert into public.order_events (
    order_id, order_ref, actor_id, actor_name, actor_role, action_key, params
  )
  values (
    v_order.id,
    v_order.reference,
    p_actor_id,
    p_actor_name,
    p_actor_role,
    'history.actions.order_completed',
    '{}'::jsonb
  );

  insert into public.notifications (
    target_role, type, severity, title_key, message_key, params, order_id
  )
  values
    ('commercial', 'order_completed', 'success', 'notifications.types.order_completed_title', 'notifications.types.order_completed_body',
      jsonb_build_object('ref', v_order.reference, 'product', v_order.product, 'qty', v_order.quantity_kg), v_order.id),
    ('admin', 'order_completed', 'success', 'notifications.types.order_completed_title', 'notifications.types.order_completed_body',
      jsonb_build_object('ref', v_order.reference, 'product', v_order.product, 'qty', v_order.quantity_kg), v_order.id);

  return true;
end;
$$;

-- 7. Tier 1: Farm Coordinator (Own Farms) - Partial Split & Forward Remainder to Producer Manager
drop function if exists public.rpc_save_order_allocations(uuid, jsonb);

create or replace function public.rpc_save_order_allocations(
  p_order_id uuid,
  p_items jsonb,
  p_forward_remainder boolean default false
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_profile public.profiles;
  v_order public.orders;
  v_item jsonb;
  v_farm_id uuid;
  v_farm public.farms;
  v_qty integer;
  v_total integer := 0;
  v_rem integer := 0;
  v_seen_farms uuid[] := array[]::uuid[];
  v_summary text := '';
  v_has_downstream boolean := false;
begin
  select * into v_profile from public.profiles where id = auth.uid() and is_active = true;
  if v_profile.id is null or v_profile.role::text not in ('farm_coordinator', 'admin') then
    raise exception 'Unauthorized: active Farm Coordinator or Admin role required';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if v_order.id is null then
    raise exception 'Order not found';
  end if;

  if v_order.status = 'completed' or v_order.harvest_started_at is not null then
    raise exception 'Cannot modify own-farm allocations after own harvesting has started';
  end if;

  select exists(
    select 1 from public.farm_allocations
    where order_id = p_order_id and allocation_tier = 'producer'
  ) or exists(
    select 1 from public.purchase_orders where order_id = p_order_id
  ) or v_order.forwarded_to_purchase_kg > 0
  into v_has_downstream;

  if v_has_downstream then
    raise exception 'Cannot modify own-farm allocations after downstream tiers have started sourcing';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'Allocation payload must be a JSON array';
  end if;

  if not p_forward_remainder and jsonb_array_length(p_items) = 0 then
    raise exception 'At least one farm allocation is required';
  end if;

  -- Pass 1: Validate active 'own' farms and quantities
  for v_item in select * from jsonb_array_elements(p_items)
  loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'Each allocation item must be an object';
    end if;

    begin
      v_farm_id := (v_item ->> 'farmId')::uuid;
      v_qty := (v_item ->> 'allocatedQtyKg')::integer;
    exception when others then
      raise exception 'Invalid farmId or allocatedQtyKg in allocation payload';
    end;

    if v_farm_id is null or v_qty is null or v_qty <= 0 then
      raise exception 'Each allocation must specify a valid farm and quantity > 0';
    end if;

    if v_farm_id = any(v_seen_farms) then
      raise exception 'Duplicate farm assignment detected in allocation payload';
    end if;
    v_seen_farms := array_append(v_seen_farms, v_farm_id);

    select * into v_farm from public.farms where id = v_farm_id for share;
    if v_farm.id is null or not v_farm.is_active or v_farm.farm_type <> 'own' then
      raise exception 'Selected farm does not exist, is inactive, or is not a company-owned farm';
    end if;

    v_total := v_total + v_qty;
  end loop;

  if v_total > v_order.quantity_kg then
    raise exception 'Allocated sum (% kg) cannot exceed requested quantity (% kg)', v_total, v_order.quantity_kg;
  end if;

  if not p_forward_remainder and v_total <> v_order.quantity_kg then
    raise exception 'Allocated sum (% kg) must equal requested order quantity (% kg)', v_total, v_order.quantity_kg;
  end if;

  v_rem := v_order.quantity_kg - v_total;
  if p_forward_remainder and v_rem <= 0 then
    raise exception 'No remaining quantity to forward to Producteurs';
  end if;

  -- Pass 2: Replace 'own' allocations atomically
  delete from public.farm_allocations
  where order_id = p_order_id and allocation_tier = 'own';

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_farm_id := (v_item ->> 'farmId')::uuid;
    v_qty := (v_item ->> 'allocatedQtyKg')::integer;
    select * into v_farm from public.farms where id = v_farm_id;

    insert into public.farm_allocations (
      order_id, farm_id, farm_name_snapshot, allocated_qty_kg, allocation_tier, harvest_status, current_progress_pct
    )
    values (p_order_id, v_farm.id, v_farm.name, v_qty, 'own', 'pending', 0);

    v_summary := case when v_summary = '' then '' else v_summary || ', ' end
      || v_farm.name || ' (' || v_qty || ' kg)';
  end loop;

  update public.orders
  set
    status = case when status = 'pending_allocation' then 'allocated'::public.order_status else status end,
    allocated_at = coalesce(allocated_at, now()),
    forwarded_to_producer_kg = v_rem,
    producer_forwarded_at = case when v_rem > 0 then now() else null end,
    producer_forwarded_by = case when v_rem > 0 then v_profile.id else null end,
    producer_forwarded_by_name = case when v_rem > 0 then v_profile.full_name else null end,
    updated_at = now()
  where id = p_order_id;

  if v_total > 0 then
    insert into public.order_events (
      order_id, order_ref, actor_id, actor_name, actor_role, action_key, params
    )
    values (
      v_order.id,
      v_order.reference,
      v_profile.id,
      v_profile.full_name,
      v_profile.role,
      'history.actions.farms_allocated',
      jsonb_build_object('summary', v_summary)
    );
  end if;

  if v_rem > 0 then
    insert into public.order_events (
      order_id, order_ref, actor_id, actor_name, actor_role, action_key, params
    )
    values (
      v_order.id,
      v_order.reference,
      v_profile.id,
      v_profile.full_name,
      v_profile.role,
      'history.actions.forwarded_to_producer',
      jsonb_build_object('qty', v_rem, 'ownQty', v_total)
    );

    insert into public.notifications (
      target_role, type, severity, title_key, message_key, params, order_id
    )
    values (
      'producer_manager'::public.user_role,
      'forwarded_to_producer',
      case when v_order.priority = 'urgent' then 'urgent'::public.notification_severity else 'info'::public.notification_severity end,
      'notifications.types.forwarded_to_producer_title',
      'notifications.types.forwarded_to_producer_body',
      jsonb_build_object(
        'ref', v_order.reference,
        'qty', v_rem,
        'product', v_order.product,
        'totalQty', v_order.quantity_kg
      ),
      v_order.id
    );
  end if;
end;
$$;

-- Update rpc_start_harvesting to start ONLY 'own' tier allocations independently
create or replace function public.rpc_start_harvesting(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_profile public.profiles;
  v_order public.orders;
  v_settings public.app_settings;
  v_farms_count integer;
begin
  select * into v_profile from public.profiles where id = auth.uid() and is_active = true;
  if v_profile.id is null or v_profile.role::text not in ('farm_coordinator', 'admin') then
    raise exception 'Unauthorized: active Farm Coordinator or Admin role required';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if v_order.id is null or v_order.harvest_started_at is not null then
    raise exception 'Order is not eligible to start own-farm harvesting';
  end if;

  select count(*) into v_farms_count
  from public.farm_allocations
  where order_id = p_order_id and allocation_tier = 'own';

  if v_farms_count = 0 then
    raise exception 'Order has no company-owned farm allocations';
  end if;

  select * into v_settings from public.app_settings where singleton = true;

  update public.orders
  set status = 'in_progress', harvest_started_at = now(), updated_at = now()
  where id = p_order_id;

  update public.farm_allocations
  set harvest_status = 'in_progress', harvest_started_at = now(), last_reminder_at = now()
  where order_id = p_order_id and allocation_tier = 'own';

  insert into public.notifications (
    target_role, type, severity, title_key, message_key, params, order_id
  )
  values (
    'transport',
    'harvest_started',
    case when v_order.priority = 'urgent' then 'urgent'::public.notification_severity else 'info'::public.notification_severity end,
    'notifications.types.harvest_started_title',
    'notifications.types.harvest_started_body',
    jsonb_build_object(
      'ref', v_order.reference,
      'farmsCount', v_farms_count,
      'qty', v_order.quantity_kg,
      'product', v_order.product
    ),
    v_order.id
  );

  insert into public.order_events (
    order_id, order_ref, actor_id, actor_name, actor_role, action_key, params
  )
  values (
    v_order.id,
    v_order.reference,
    v_profile.id,
    v_profile.full_name,
    v_profile.role,
    'history.actions.harvest_started',
    jsonb_build_object('interval', v_settings.harvest_reminder_interval_minutes)
  );
end;
$$;

-- 8. Tier 2: Producer Manager RPCs (Partial Split + Forward to Purchase Agent)
create or replace function public.rpc_producer_save_allocations(
  p_order_id uuid,
  p_items jsonb,
  p_forward_remainder boolean default false
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_profile public.profiles;
  v_order public.orders;
  v_item jsonb;
  v_farm_id uuid;
  v_farm public.farms;
  v_qty integer;
  v_total integer := 0;
  v_budget integer := 0;
  v_rem integer := 0;
  v_seen_farms uuid[] := array[]::uuid[];
  v_summary text := '';
  v_has_purchases boolean := false;
begin
  select * into v_profile from public.profiles where id = auth.uid() and is_active = true;
  if v_profile.id is null or v_profile.role::text not in ('producer_manager', 'admin') then
    raise exception 'Unauthorized: active Producer Manager or Admin role required';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if v_order.id is null or v_order.forwarded_to_producer_kg <= 0 then
    raise exception 'Order has no quantity forwarded to Producteurs';
  end if;

  if v_order.status = 'completed' or v_order.producer_harvest_started_at is not null then
    raise exception 'Cannot modify Producteur allocations after producer harvesting has started';
  end if;

  select exists(select 1 from public.purchase_orders where order_id = p_order_id)
  into v_has_purchases;

  if v_has_purchases then
    raise exception 'Cannot modify Producteur split after purchases have been recorded';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'Allocation payload must be a JSON array';
  end if;

  if not p_forward_remainder and jsonb_array_length(p_items) = 0 then
    raise exception 'At least one Producteur farm allocation is required';
  end if;

  v_budget := v_order.forwarded_to_producer_kg;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'Each allocation item must be an object';
    end if;

    begin
      v_farm_id := (v_item ->> 'farmId')::uuid;
      v_qty := (v_item ->> 'allocatedQtyKg')::integer;
    exception when others then
      raise exception 'Invalid farmId or allocatedQtyKg in allocation payload';
    end;

    if v_farm_id is null or v_qty is null or v_qty <= 0 then
      raise exception 'Each allocation must specify a valid farm and quantity > 0';
    end if;

    if v_farm_id = any(v_seen_farms) then
      raise exception 'Duplicate farm assignment detected in allocation payload';
    end if;
    v_seen_farms := array_append(v_seen_farms, v_farm_id);

    select * into v_farm from public.farms where id = v_farm_id for share;
    if v_farm.id is null or not v_farm.is_active or v_farm.farm_type <> 'producer' then
      raise exception 'Selected farm does not exist, is inactive, or is not a Producteur farm';
    end if;

    v_total := v_total + v_qty;
  end loop;

  if v_total > v_budget then
    raise exception 'Allocated sum (% kg) cannot exceed Producteur remainder (% kg)', v_total, v_budget;
  end if;

  if not p_forward_remainder and v_total <> v_budget then
    raise exception 'Allocated sum (% kg) must equal Producteur remainder (% kg)', v_total, v_budget;
  end if;

  v_rem := v_budget - v_total;
  if p_forward_remainder and v_rem <= 0 then
    raise exception 'No remaining quantity to forward to Purchase Agent';
  end if;

  delete from public.farm_allocations
  where order_id = p_order_id and allocation_tier = 'producer';

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_farm_id := (v_item ->> 'farmId')::uuid;
    v_qty := (v_item ->> 'allocatedQtyKg')::integer;
    select * into v_farm from public.farms where id = v_farm_id;

    insert into public.farm_allocations (
      order_id, farm_id, farm_name_snapshot, allocated_qty_kg, allocation_tier, harvest_status, current_progress_pct
    )
    values (p_order_id, v_farm.id, v_farm.name, v_qty, 'producer', 'pending', 0);

    v_summary := case when v_summary = '' then '' else v_summary || ', ' end
      || v_farm.name || ' (' || v_qty || ' kg)';
  end loop;

  update public.orders
  set
    forwarded_to_purchase_kg = v_rem,
    purchase_forwarded_at = case when v_rem > 0 then now() else null end,
    purchase_forwarded_by = case when v_rem > 0 then v_profile.id else null end,
    purchase_forwarded_by_name = case when v_rem > 0 then v_profile.full_name else null end,
    updated_at = now()
  where id = p_order_id;

  if v_total > 0 then
    insert into public.order_events (
      order_id, order_ref, actor_id, actor_name, actor_role, action_key, params
    )
    values (
      v_order.id,
      v_order.reference,
      v_profile.id,
      v_profile.full_name,
      v_profile.role,
      'history.actions.producer_farms_allocated',
      jsonb_build_object('summary', v_summary)
    );
  end if;

  if v_rem > 0 then
    insert into public.order_events (
      order_id, order_ref, actor_id, actor_name, actor_role, action_key, params
    )
    values (
      v_order.id,
      v_order.reference,
      v_profile.id,
      v_profile.full_name,
      v_profile.role,
      'history.actions.forwarded_to_purchase',
      jsonb_build_object('qty', v_rem, 'producerQty', v_total)
    );

    insert into public.notifications (
      target_role, type, severity, title_key, message_key, params, order_id
    )
    values (
      'purchase_agent'::public.user_role,
      'forwarded_to_purchase',
      case when v_order.priority = 'urgent' then 'urgent'::public.notification_severity else 'info'::public.notification_severity end,
      'notifications.types.forwarded_to_purchase_title',
      'notifications.types.forwarded_to_purchase_body',
      jsonb_build_object(
        'ref', v_order.reference,
        'qty', v_rem,
        'product', v_order.product,
        'totalQty', v_order.quantity_kg
      ),
      v_order.id
    );
  end if;
end;
$$;

create or replace function public.rpc_producer_start_harvesting(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_profile public.profiles;
  v_order public.orders;
  v_settings public.app_settings;
  v_farms_count integer;
begin
  select * into v_profile from public.profiles where id = auth.uid() and is_active = true;
  if v_profile.id is null or v_profile.role::text not in ('producer_manager', 'admin') then
    raise exception 'Unauthorized: active Producer Manager or Admin role required';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if v_order.id is null or v_order.producer_harvest_started_at is not null then
    raise exception 'Order is not eligible to start Producteur harvesting';
  end if;

  select count(*) into v_farms_count
  from public.farm_allocations
  where order_id = p_order_id and allocation_tier = 'producer';

  if v_farms_count = 0 then
    raise exception 'Order has no Producteur farm allocations';
  end if;

  select * into v_settings from public.app_settings where singleton = true;

  update public.orders
  set status = 'in_progress', producer_harvest_started_at = now(), updated_at = now()
  where id = p_order_id;

  update public.farm_allocations
  set harvest_status = 'in_progress', harvest_started_at = now(), last_reminder_at = now()
  where order_id = p_order_id and allocation_tier = 'producer';

  insert into public.notifications (
    target_role, type, severity, title_key, message_key, params, order_id
  )
  values (
    'transport',
    'harvest_started',
    case when v_order.priority = 'urgent' then 'urgent'::public.notification_severity else 'info'::public.notification_severity end,
    'notifications.types.harvest_started_title',
    'notifications.types.harvest_started_body',
    jsonb_build_object(
      'ref', v_order.reference,
      'farmsCount', v_farms_count,
      'qty', v_order.quantity_kg,
      'product', v_order.product
    ),
    v_order.id
  );

  insert into public.order_events (
    order_id, order_ref, actor_id, actor_name, actor_role, action_key, params
  )
  values (
    v_order.id,
    v_order.reference,
    v_profile.id,
    v_profile.full_name,
    v_profile.role,
    'history.actions.producer_harvest_started',
    jsonb_build_object('interval', v_settings.harvest_reminder_interval_minutes)
  );
end;
$$;

-- 9. Update Progress & Correction & Reminders RPCs to support both 'own' and 'producer' tiers
create or replace function public.rpc_update_farm_progress(
  p_order_id uuid,
  p_allocation_id uuid,
  p_new_pct smallint
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_profile public.profiles;
  v_order public.orders;
  v_alloc public.farm_allocations;
  v_settings public.app_settings;
  v_farm_name text;
  v_step_exists boolean;
  v_is_complete boolean;
  v_crossed_prep boolean;
begin
  select * into v_profile from public.profiles where id = auth.uid() and is_active = true;
  if v_profile.id is null or v_profile.role::text not in ('farm_coordinator', 'producer_manager', 'admin') then
    raise exception 'Unauthorized: active Farm Coordinator, Producer Manager, or Admin role required';
  end if;

  select exists(select 1 from public.harvest_progress_steps where percentage = p_new_pct)
    into v_step_exists;
  if not v_step_exists then
    raise exception 'Percentage % is not in configured harvest progress steps', p_new_pct;
  end if;

  select * into v_order from public.orders where id = p_order_id;
  select * into v_alloc
  from public.farm_allocations
  where id = p_allocation_id and order_id = p_order_id
  for update;

  if v_order.id is null or v_alloc.id is null or v_alloc.harvest_status <> 'in_progress' then
    raise exception 'Active farm allocation not found';
  end if;

  if v_profile.role::text <> 'admin' then
    if v_alloc.allocation_tier = 'own' and v_profile.role::text <> 'farm_coordinator' then
      raise exception 'Unauthorized: only Farm Coordinator or Admin may update own-farm progress';
    end if;
    if v_alloc.allocation_tier = 'producer' and v_profile.role::text <> 'producer_manager' then
      raise exception 'Unauthorized: only Producer Manager or Admin may update Producteur progress';
    end if;
  end if;

  if p_new_pct <= v_alloc.current_progress_pct then
    raise exception 'Progress can only move forward (current: % pct, requested: % pct)',
      v_alloc.current_progress_pct, p_new_pct;
  end if;

  select * into v_settings from public.app_settings where singleton = true;
  select coalesce(f.name, v_alloc.farm_name_snapshot) into v_farm_name
  from public.farms f where f.id = v_alloc.farm_id;

  v_is_complete := p_new_pct = 100;
  v_crossed_prep := (not v_is_complete)
    and (not v_alloc.prep_alert_sent)
    and (p_new_pct >= v_settings.transport_prep_alert_threshold_pct);

  update public.farm_allocations
  set
    current_progress_pct = p_new_pct,
    harvest_status = case when v_is_complete then 'completed'::public.harvest_status else 'in_progress'::public.harvest_status end,
    harvest_completed_at = case when v_is_complete then now() else harvest_completed_at end,
    last_progress_at = now(),
    prep_alert_sent = prep_alert_sent or v_crossed_prep or v_is_complete
  where id = p_allocation_id;

  insert into public.harvest_progress_events (
    farm_allocation_id, previous_pct, new_pct, is_correction, reason, recorded_by, recorded_by_name
  )
  values (p_allocation_id, v_alloc.current_progress_pct, p_new_pct, false, null, v_profile.id, v_profile.full_name);

  insert into public.order_events (
    order_id, order_ref, actor_id, actor_name, actor_role, action_key, params
  )
  values (
    v_order.id,
    v_order.reference,
    v_profile.id,
    v_profile.full_name,
    v_profile.role,
    'history.actions.progress_updated',
    jsonb_build_object('farm', v_farm_name, 'prev', v_alloc.current_progress_pct, 'next', p_new_pct)
  );

  if v_crossed_prep then
    insert into public.notifications (
      target_role, type, severity, title_key, message_key, params, order_id, allocation_id
    )
    values (
      'transport',
      'transport_prep',
      case when v_order.priority = 'urgent' then 'urgent'::public.notification_severity else 'warning'::public.notification_severity end,
      'notifications.types.transport_prep_title',
      'notifications.types.transport_prep_body',
      jsonb_build_object('ref', v_order.reference, 'farm', v_farm_name, 'pct', p_new_pct, 'qty', v_alloc.allocated_qty_kg, 'product', v_order.product),
      v_order.id,
      v_alloc.id
    );
  end if;

  if v_is_complete then
    insert into public.notifications (
      target_role, type, severity, title_key, message_key, params, order_id, allocation_id
    )
    values (
      'transport',
      'harvest_ready',
      case when v_order.priority = 'urgent' then 'urgent'::public.notification_severity else 'success'::public.notification_severity end,
      'notifications.types.harvest_ready_title',
      'notifications.types.harvest_ready_body',
      jsonb_build_object('ref', v_order.reference, 'farm', v_farm_name, 'qty', v_alloc.allocated_qty_kg, 'product', v_order.product),
      v_order.id,
      v_alloc.id
    );

    insert into public.order_events (
      order_id, order_ref, actor_id, actor_name, actor_role, action_key, params
    )
    values (
      v_order.id,
      v_order.reference,
      v_profile.id,
      v_profile.full_name,
      v_profile.role,
      'history.actions.harvest_completed',
      jsonb_build_object('farm', v_farm_name)
    );
  end if;
end;
$$;

create or replace function public.rpc_correct_farm_progress(
  p_order_id uuid,
  p_allocation_id uuid,
  p_corrected_pct smallint,
  p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_profile public.profiles;
  v_order public.orders;
  v_alloc public.farm_allocations;
  v_settings public.app_settings;
  v_farm_name text;
  v_step_exists boolean;
  v_clean_reason text;
  v_affects_transport_prep boolean;
  v_drops_below_threshold boolean;
begin
  select * into v_profile from public.profiles where id = auth.uid() and is_active = true;
  if v_profile.id is null or v_profile.role::text not in ('farm_coordinator', 'producer_manager', 'admin') then
    raise exception 'Unauthorized: active Farm Coordinator, Producer Manager, or Admin role required';
  end if;

  select exists(
    select 1 from public.harvest_progress_steps
    where percentage = p_corrected_pct and percentage < 100
  ) into v_step_exists;
  if not v_step_exists then
    raise exception 'Corrected percentage % must be a configured active step below 100%%', p_corrected_pct;
  end if;

  select * into v_order from public.orders where id = p_order_id;
  select * into v_alloc
  from public.farm_allocations
  where id = p_allocation_id and order_id = p_order_id
  for update;

  if v_order.id is null or v_alloc.id is null then
    raise exception 'Farm allocation not found';
  end if;

  if v_profile.role::text <> 'admin' then
    if v_alloc.allocation_tier = 'own' and v_profile.role::text <> 'farm_coordinator' then
      raise exception 'Unauthorized: only Farm Coordinator or Admin may correct own-farm progress';
    end if;
    if v_alloc.allocation_tier = 'producer' and v_profile.role::text <> 'producer_manager' then
      raise exception 'Unauthorized: only Producer Manager or Admin may correct Producteur progress';
    end if;
  end if;

  if v_alloc.harvest_status <> 'in_progress' or v_alloc.current_progress_pct >= 100 then
    raise exception 'Completed harvest (100%%) or inactive allocation cannot be corrected';
  end if;

  if v_alloc.pickup_done or v_alloc.received_done then
    raise exception 'Cannot correct progress after pickup or reception has been confirmed';
  end if;

  if p_corrected_pct >= v_alloc.current_progress_pct then
    raise exception 'Correction must specify a percentage lower than current progress (current: % pct, requested: % pct)',
      v_alloc.current_progress_pct, p_corrected_pct;
  end if;

  select * into v_settings from public.app_settings where singleton = true;
  select coalesce(f.name, v_alloc.farm_name_snapshot) into v_farm_name
  from public.farms f where f.id = v_alloc.farm_id;

  v_clean_reason := nullif(trim(coalesce(p_reason, '')), '');
  v_affects_transport_prep := v_alloc.prep_alert_sent
    or v_alloc.current_progress_pct >= v_settings.transport_prep_alert_threshold_pct;
  v_drops_below_threshold := p_corrected_pct < v_settings.transport_prep_alert_threshold_pct;

  perform set_config('app.allow_progress_correction', 'true', true);

  update public.farm_allocations
  set
    current_progress_pct = p_corrected_pct,
    last_progress_at = now(),
    prep_alert_sent = case when v_drops_below_threshold then false else prep_alert_sent end
  where id = p_allocation_id;

  perform set_config('app.allow_progress_correction', 'false', true);

  insert into public.harvest_progress_events (
    farm_allocation_id, previous_pct, new_pct, is_correction, reason, recorded_by, recorded_by_name
  )
  values (
    p_allocation_id,
    v_alloc.current_progress_pct,
    p_corrected_pct,
    true,
    v_clean_reason,
    v_profile.id,
    v_profile.full_name
  );

  insert into public.order_events (
    order_id, order_ref, actor_id, actor_name, actor_role, action_key, params
  )
  values (
    v_order.id,
    v_order.reference,
    v_profile.id,
    v_profile.full_name,
    v_profile.role,
    case
      when v_clean_reason is not null then 'history.actions.progress_corrected_with_reason'
      else 'history.actions.progress_corrected'
    end,
    jsonb_build_object(
      'farm', v_farm_name,
      'prev', v_alloc.current_progress_pct,
      'next', p_corrected_pct,
      'reason', coalesce(v_clean_reason, '')
    )
  );

  if v_affects_transport_prep then
    insert into public.notifications (
      target_role, type, severity, title_key, message_key, params, order_id, allocation_id
    )
    values (
      'transport',
      'transport_prep_corrected',
      case when v_order.priority = 'urgent' then 'urgent'::public.notification_severity else 'warning'::public.notification_severity end,
      'notifications.types.transport_prep_corrected_title',
      'notifications.types.transport_prep_corrected_body',
      jsonb_build_object(
        'ref', v_order.reference,
        'farm', v_farm_name,
        'prev', v_alloc.current_progress_pct,
        'pct', p_corrected_pct,
        'qty', v_alloc.allocated_qty_kg,
        'product', v_order.product
      ),
      v_order.id,
      v_alloc.id
    );
  end if;
end;
$$;

create or replace function public.rpc_trigger_active_reminders(p_force boolean default false)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_jwt_role text := coalesce(current_setting('request.jwt.claim.role', true), '');
  v_caller_role_text text;
  v_interval integer;
  v_rec record;
  v_count integer := 0;
begin
  if v_jwt_role = 'service_role' or (auth.uid() is null and session_user in ('postgres', 'supabase_admin')) then
    v_caller_role_text := 'scheduler';
  else
    select role::text into v_caller_role_text
    from public.profiles
    where id = auth.uid() and is_active = true;

    if v_caller_role_text is null or v_caller_role_text not in ('farm_coordinator', 'producer_manager', 'admin') then
      raise exception 'Unauthorized: active Farm Coordinator, Producer Manager, Admin, or scheduler required';
    end if;
  end if;

  select harvest_reminder_interval_minutes into v_interval
  from public.app_settings where singleton = true;

  for v_rec in
    select
      a.id as alloc_id,
      a.order_id,
      a.allocation_tier,
      a.current_progress_pct,
      coalesce(f.name, a.farm_name_snapshot) as farm_name,
      o.reference,
      o.priority
    from public.farm_allocations a
    join public.orders o on o.id = a.order_id
    left join public.farms f on f.id = a.farm_id
    where o.status = 'in_progress'
      and a.harvest_status = 'in_progress'
      and a.harvest_started_at is not null
      and a.current_progress_pct < 100
      and (
        v_caller_role_text in ('scheduler', 'admin')
        or (v_caller_role_text = 'farm_coordinator' and a.allocation_tier = 'own')
        or (v_caller_role_text = 'producer_manager' and a.allocation_tier = 'producer')
      )
      and (
        p_force = true
        or now() - coalesce(a.last_reminder_at, a.harvest_started_at)
           >= make_interval(mins => v_interval)
      )
    for update of a skip locked
  loop
    insert into public.notifications (
      target_role, type, severity, title_key, message_key, params, order_id, allocation_id
    )
    values (
      case
        when v_rec.allocation_tier = 'producer' then 'producer_manager'::public.user_role
        else 'farm_coordinator'::public.user_role
      end,
      'harvest_reminder',
      case when v_rec.priority = 'urgent' then 'urgent'::public.notification_severity else 'warning'::public.notification_severity end,
      'notifications.types.harvest_reminder_title',
      'notifications.types.harvest_reminder_body',
      jsonb_build_object('ref', v_rec.reference, 'farm', v_rec.farm_name, 'pct', v_rec.current_progress_pct),
      v_rec.order_id,
      v_rec.alloc_id
    );

    update public.farm_allocations set last_reminder_at = now() where id = v_rec.alloc_id;
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

-- 10. Tier 3: Purchase Agent RPCs (Always Direct to Station - No Transport)
create or replace function public.rpc_add_purchase_order(
  p_order_id uuid,
  p_supplier_name text,
  p_quantity_kg integer,
  p_notes text default null,
  p_dispatch_now boolean default false
)
returns public.purchase_orders
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_profile public.profiles;
  v_order public.orders;
  v_existing_kg integer := 0;
  v_purchase public.purchase_orders;
  v_clean_supplier text;
  v_clean_notes text;
begin
  select * into v_profile from public.profiles where id = auth.uid() and is_active = true;
  if v_profile.id is null or v_profile.role::text not in ('purchase_agent', 'admin') then
    raise exception 'Unauthorized: active Purchase Agent or Admin role required';
  end if;

  v_clean_supplier := trim(coalesce(p_supplier_name, ''));
  v_clean_notes := nullif(trim(coalesce(p_notes, '')), '');

  if length(v_clean_supplier) = 0 or p_quantity_kg is null or p_quantity_kg <= 0 then
    raise exception 'Supplier name and positive quantity (kg) are required';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if v_order.id is null or v_order.forwarded_to_purchase_kg <= 0 then
    raise exception 'Order has no remaining quantity forwarded for purchase';
  end if;

  if v_order.status = 'completed' then
    raise exception 'Order is already completed';
  end if;

  select coalesce(sum(quantity_kg), 0)
  into v_existing_kg
  from public.purchase_orders
  where order_id = p_order_id;

  if v_existing_kg + p_quantity_kg > v_order.forwarded_to_purchase_kg then
    raise exception 'Purchase total (% kg) exceeds forwarded purchase budget (% kg)',
      v_existing_kg + p_quantity_kg, v_order.forwarded_to_purchase_kg;
  end if;

  insert into public.purchase_orders (
    order_id,
    supplier_name,
    quantity_kg,
    notes,
    status,
    created_by,
    created_by_name,
    dispatched_at,
    dispatched_by,
    dispatched_by_name
  )
  values (
    p_order_id,
    v_clean_supplier,
    p_quantity_kg,
    v_clean_notes,
    case when p_dispatch_now then 'dispatched_to_station' else 'sourcing' end,
    v_profile.id,
    v_profile.full_name,
    case when p_dispatch_now then now() else null end,
    case when p_dispatch_now then v_profile.id else null end,
    case when p_dispatch_now then v_profile.full_name else null end
  )
  returning * into v_purchase;

  if v_order.status in ('pending_allocation', 'allocated') then
    update public.orders
    set status = 'in_progress', updated_at = now()
    where id = p_order_id;
  end if;

  insert into public.order_events (
    order_id, order_ref, actor_id, actor_name, actor_role, action_key, params
  )
  values (
    v_order.id,
    v_order.reference,
    v_profile.id,
    v_profile.full_name,
    v_profile.role,
    'history.actions.purchase_created',
    jsonb_build_object('supplier', v_clean_supplier, 'qty', p_quantity_kg)
  );

  if p_dispatch_now then
    insert into public.order_events (
      order_id, order_ref, actor_id, actor_name, actor_role, action_key, params
    )
    values (
      v_order.id,
      v_order.reference,
      v_profile.id,
      v_profile.full_name,
      v_profile.role,
      'history.actions.purchase_dispatched',
      jsonb_build_object('supplier', v_clean_supplier, 'qty', p_quantity_kg)
    );

    insert into public.notifications (
      target_role, type, severity, title_key, message_key, params, order_id
    )
    values (
      'warehouse',
      'purchase_dispatched',
      case when v_order.priority = 'urgent' then 'urgent'::public.notification_severity else 'info'::public.notification_severity end,
      'notifications.types.purchase_dispatched_title',
      'notifications.types.purchase_dispatched_body',
      jsonb_build_object(
        'ref', v_order.reference,
        'supplier', v_clean_supplier,
        'qty', p_quantity_kg,
        'product', v_order.product
      ),
      v_order.id
    );
  end if;

  return v_purchase;
end;
$$;

create or replace function public.rpc_dispatch_purchase_to_station(p_purchase_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_profile public.profiles;
  v_purchase public.purchase_orders;
  v_order public.orders;
begin
  select * into v_profile from public.profiles where id = auth.uid() and is_active = true;
  if v_profile.id is null or v_profile.role::text not in ('purchase_agent', 'admin') then
    raise exception 'Unauthorized: active Purchase Agent or Admin role required';
  end if;

  select * into v_purchase from public.purchase_orders where id = p_purchase_id for update;
  if v_purchase.id is null or v_purchase.status <> 'sourcing' then
    raise exception 'Purchase item is not in sourcing status';
  end if;

  select * into v_order from public.orders where id = v_purchase.order_id;

  update public.purchase_orders
  set
    status = 'dispatched_to_station',
    dispatched_at = now(),
    dispatched_by = v_profile.id,
    dispatched_by_name = v_profile.full_name
  where id = p_purchase_id;

  insert into public.order_events (
    order_id, order_ref, actor_id, actor_name, actor_role, action_key, params
  )
  values (
    v_order.id,
    v_order.reference,
    v_profile.id,
    v_profile.full_name,
    v_profile.role,
    'history.actions.purchase_dispatched',
    jsonb_build_object('supplier', v_purchase.supplier_name, 'qty', v_purchase.quantity_kg)
  );

  insert into public.notifications (
    target_role, type, severity, title_key, message_key, params, order_id
  )
  values (
    'warehouse',
    'purchase_dispatched',
    case when v_order.priority = 'urgent' then 'urgent'::public.notification_severity else 'info'::public.notification_severity end,
    'notifications.types.purchase_dispatched_title',
    'notifications.types.purchase_dispatched_body',
    jsonb_build_object(
      'ref', v_order.reference,
      'supplier', v_purchase.supplier_name,
      'qty', v_purchase.quantity_kg,
      'product', v_order.product
    ),
    v_order.id
  );
end;
$$;

create or replace function public.rpc_delete_purchase_order(p_purchase_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_profile public.profiles;
  v_purchase public.purchase_orders;
begin
  select * into v_profile from public.profiles where id = auth.uid() and is_active = true;
  if v_profile.id is null or v_profile.role::text not in ('purchase_agent', 'admin') then
    raise exception 'Unauthorized: active Purchase Agent or Admin role required';
  end if;

  select * into v_purchase from public.purchase_orders where id = p_purchase_id for update;
  if v_purchase.id is null or v_purchase.status <> 'sourcing' then
    raise exception 'Only unsent sourcing purchases can be removed';
  end if;

  delete from public.purchase_orders where id = p_purchase_id;
end;
$$;

create or replace function public.rpc_flag_purchase_shortfall(
  p_order_id uuid,
  p_note text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_profile public.profiles;
  v_order public.orders;
  v_clean_note text;
begin
  select * into v_profile from public.profiles where id = auth.uid() and is_active = true;
  if v_profile.id is null or v_profile.role::text not in ('purchase_agent', 'admin') then
    raise exception 'Unauthorized: active Purchase Agent or Admin role required';
  end if;

  v_clean_note := trim(coalesce(p_note, ''));
  if length(v_clean_note) = 0 then
    raise exception 'Please provide a brief reason for the sourcing alert';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if v_order.id is null then
    raise exception 'Order not found';
  end if;

  update public.orders
  set shortfall_flagged = true, shortfall_note = v_clean_note, updated_at = now()
  where id = p_order_id;

  insert into public.order_events (
    order_id, order_ref, actor_id, actor_name, actor_role, action_key, params
  )
  values (
    v_order.id,
    v_order.reference,
    v_profile.id,
    v_profile.full_name,
    v_profile.role,
    'history.actions.purchase_shortfall_flagged',
    jsonb_build_object('note', v_clean_note)
  );

  insert into public.notifications (
    target_role, type, severity, title_key, message_key, params, order_id
  )
  values
    ('commercial', 'sourcing_shortfall', 'urgent', 'notifications.types.sourcing_shortfall_title', 'notifications.types.sourcing_shortfall_body',
      jsonb_build_object('ref', v_order.reference, 'product', v_order.product, 'note', v_clean_note), v_order.id),
    ('admin', 'sourcing_shortfall', 'urgent', 'notifications.types.sourcing_shortfall_title', 'notifications.types.sourcing_shortfall_body',
      jsonb_build_object('ref', v_order.reference, 'product', v_order.product, 'note', v_clean_note), v_order.id);
end;
$$;

-- 11. Station Reception RPCs (Both Farm Allocations AND Direct Supplier Purchases)
create or replace function public.rpc_confirm_warehouse_received(
  p_order_id uuid,
  p_allocation_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_profile public.profiles;
  v_order public.orders;
  v_alloc public.farm_allocations;
  v_farm_name text;
begin
  select * into v_profile from public.profiles where id = auth.uid() and is_active = true;
  if v_profile.id is null or v_profile.role::text not in ('warehouse', 'admin') then
    raise exception 'Unauthorized: active Warehouse or Admin role required';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  select * into v_alloc
  from public.farm_allocations
  where id = p_allocation_id and order_id = p_order_id
  for update;

  if v_order.id is null or v_alloc.id is null or not v_alloc.pickup_done or v_alloc.received_done then
    raise exception 'Delivery is not ready for station reception';
  end if;

  select coalesce(f.name, v_alloc.farm_name_snapshot) into v_farm_name
  from public.farms f where f.id = v_alloc.farm_id;

  update public.farm_allocations
  set received_done = true, received_done_at = now(), received_done_by = v_profile.id, received_done_by_name = v_profile.full_name
  where id = p_allocation_id;

  insert into public.order_events (
    order_id, order_ref, actor_id, actor_name, actor_role, action_key, params
  )
  values (
    v_order.id,
    v_order.reference,
    v_profile.id,
    v_profile.full_name,
    v_profile.role,
    'history.actions.warehouse_received',
    jsonb_build_object('farm', v_farm_name)
  );

  return public.fn_try_complete_order(p_order_id, v_profile.id, v_profile.full_name, v_profile.role);
end;
$$;

create or replace function public.rpc_confirm_purchase_received(
  p_order_id uuid,
  p_purchase_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_profile public.profiles;
  v_order public.orders;
  v_purchase public.purchase_orders;
begin
  select * into v_profile from public.profiles where id = auth.uid() and is_active = true;
  if v_profile.id is null or v_profile.role::text not in ('warehouse', 'admin') then
    raise exception 'Unauthorized: active Warehouse or Admin role required';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  select * into v_purchase
  from public.purchase_orders
  where id = p_purchase_id and order_id = p_order_id
  for update;

  if v_order.id is null or v_purchase.id is null or v_purchase.status <> 'dispatched_to_station' or v_purchase.received_done then
    raise exception 'Purchase delivery is not ready for station reception';
  end if;

  update public.purchase_orders
  set
    status = 'received',
    received_done = true,
    received_at = now(),
    received_by = v_profile.id,
    received_by_name = v_profile.full_name
  where id = p_purchase_id;

  insert into public.order_events (
    order_id, order_ref, actor_id, actor_name, actor_role, action_key, params
  )
  values (
    v_order.id,
    v_order.reference,
    v_profile.id,
    v_profile.full_name,
    v_profile.role,
    'history.actions.purchase_received',
    jsonb_build_object('supplier', v_purchase.supplier_name, 'qty', v_purchase.quantity_kg)
  );

  return public.fn_try_complete_order(p_order_id, v_profile.id, v_profile.full_name, v_profile.role);
end;
$$;

-- 12. Update Admin Farm Management RPCs to support farm_type ('own' | 'producer')
drop function if exists public.rpc_admin_add_farm(text, text);
create or replace function public.rpc_admin_add_farm(
  p_name text,
  p_code text default null,
  p_farm_type text default 'own'
)
returns public.farms
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_profile public.profiles;
  v_farm public.farms;
  v_type text := case when coalesce(p_farm_type, 'own') = 'producer' then 'producer' else 'own' end;
begin
  select * into v_profile from public.profiles where id = auth.uid() and is_active = true;
  if v_profile.id is null or v_profile.role::text <> 'admin' then
    raise exception 'Unauthorized: active Admin role required';
  end if;

  if length(trim(coalesce(p_name, ''))) = 0 then
    raise exception 'Farm name is required';
  end if;

  insert into public.farms (name, code, farm_type, is_active)
  values (trim(p_name), nullif(trim(coalesce(p_code, '')), ''), v_type, true)
  returning * into v_farm;

  insert into public.order_events (actor_id, actor_name, actor_role, action_key, params)
  values (v_profile.id, v_profile.full_name, v_profile.role, 'history.actions.admin_farm_created', jsonb_build_object('name', v_farm.name));

  return v_farm;
end;
$$;

drop function if exists public.rpc_admin_update_farm(uuid, text, text);
create or replace function public.rpc_admin_update_farm(
  p_farm_id uuid,
  p_name text,
  p_code text default null,
  p_farm_type text default 'own'
)
returns public.farms
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_profile public.profiles;
  v_farm public.farms;
  v_type text := case when coalesce(p_farm_type, 'own') = 'producer' then 'producer' else 'own' end;
begin
  select * into v_profile from public.profiles where id = auth.uid() and is_active = true;
  if v_profile.id is null or v_profile.role::text <> 'admin' then
    raise exception 'Unauthorized: active Admin role required';
  end if;

  if length(trim(coalesce(p_name, ''))) = 0 then
    raise exception 'Farm name is required';
  end if;

  update public.farms
  set name = trim(p_name), code = nullif(trim(coalesce(p_code, '')), ''), farm_type = v_type, updated_at = now()
  where id = p_farm_id
  returning * into v_farm;

  if v_farm.id is null then
    raise exception 'Farm not found';
  end if;

  insert into public.order_events (actor_id, actor_name, actor_role, action_key, params)
  values (v_profile.id, v_profile.full_name, v_profile.role, 'history.actions.admin_farm_updated', jsonb_build_object('name', v_farm.name));

  return v_farm;
end;
$$;

-- 13. Least-Privilege Function Permissions
revoke all on function public.fn_try_complete_order(uuid, uuid, text, public.user_role) from public, anon, authenticated;

revoke all on function public.rpc_save_order_allocations(uuid, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.rpc_save_order_allocations(uuid, jsonb, boolean) to authenticated;

revoke all on function public.rpc_producer_save_allocations(uuid, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.rpc_producer_save_allocations(uuid, jsonb, boolean) to authenticated;

revoke all on function public.rpc_producer_start_harvesting(uuid) from public, anon, authenticated;
grant execute on function public.rpc_producer_start_harvesting(uuid) to authenticated;

revoke all on function public.rpc_add_purchase_order(uuid, text, integer, text, boolean) from public, anon, authenticated;
grant execute on function public.rpc_add_purchase_order(uuid, text, integer, text, boolean) to authenticated;

revoke all on function public.rpc_dispatch_purchase_to_station(uuid) from public, anon, authenticated;
grant execute on function public.rpc_dispatch_purchase_to_station(uuid) to authenticated;

revoke all on function public.rpc_delete_purchase_order(uuid) from public, anon, authenticated;
grant execute on function public.rpc_delete_purchase_order(uuid) to authenticated;

revoke all on function public.rpc_flag_purchase_shortfall(uuid, text) from public, anon, authenticated;
grant execute on function public.rpc_flag_purchase_shortfall(uuid, text) to authenticated;

revoke all on function public.rpc_confirm_purchase_received(uuid, uuid) from public, anon, authenticated;
grant execute on function public.rpc_confirm_purchase_received(uuid, uuid) to authenticated;

revoke all on function public.rpc_admin_add_farm(text, text, text) from public, anon, authenticated;
grant execute on function public.rpc_admin_add_farm(text, text, text) to authenticated;

revoke all on function public.rpc_admin_update_farm(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.rpc_admin_update_farm(uuid, text, text, text) to authenticated;
