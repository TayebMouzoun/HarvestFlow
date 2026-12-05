-- ============================================================================
-- HarvestFlow - Allow Farm Coordinator to manage BOTH Own Farms & Producteurs
-- Keeps producer_manager intact as a secondary role.
-- Safe, idempotent migration. Run in Supabase SQL Editor after 0006-0009.
-- ============================================================================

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
  if v_profile.id is null or v_profile.role::text not in ('farm_coordinator', 'producer_manager', 'admin') then
    raise exception 'Unauthorized: active Farm Coordinator, Producer Manager, or Admin role required';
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
  if v_profile.id is null or v_profile.role::text not in ('farm_coordinator', 'producer_manager', 'admin') then
    raise exception 'Unauthorized: active Farm Coordinator, Producer Manager, or Admin role required';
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
    if v_alloc.allocation_tier = 'producer' and v_profile.role::text not in ('farm_coordinator', 'producer_manager') then
      raise exception 'Unauthorized: only Farm Coordinator, Producer Manager, or Admin may update Producteur progress';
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
    if v_alloc.allocation_tier = 'producer' and v_profile.role::text not in ('farm_coordinator', 'producer_manager') then
      raise exception 'Unauthorized: only Farm Coordinator, Producer Manager, or Admin may correct Producteur progress';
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
        or (v_caller_role_text = 'farm_coordinator' and a.allocation_tier in ('own', 'producer'))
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

create or replace function public.rpc_mark_all_notifications_read()
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_profile public.profiles;
begin
  select * into v_profile from public.profiles where id = auth.uid() and is_active = true;
  if v_profile.id is null or v_profile.role = 'viewer' then
    raise exception 'Unauthorized';
  end if;

  insert into public.notification_reads (notification_id, user_id, read_at)
  select n.id, v_profile.id, now()
  from public.notifications n
  where (
    v_profile.role = 'admin'
    or n.target_role = v_profile.role
    or (v_profile.role = 'farm_coordinator' and n.target_role = 'producer_manager')
  )
  on conflict (notification_id, user_id) do nothing;
end;
$$;

grant execute on function public.rpc_producer_save_allocations(uuid, jsonb, boolean) to authenticated;
grant execute on function public.rpc_producer_start_harvesting(uuid) to authenticated;
grant execute on function public.rpc_update_farm_progress(uuid, uuid, smallint) to authenticated;
grant execute on function public.rpc_correct_farm_progress(uuid, uuid, smallint, text) to authenticated;
grant execute on function public.rpc_trigger_active_reminders(boolean) to authenticated, service_role;
grant execute on function public.rpc_mark_all_notifications_read() to authenticated;

notify pgrst, 'reload schema';
