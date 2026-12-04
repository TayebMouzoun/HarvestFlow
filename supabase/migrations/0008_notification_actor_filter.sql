-- ============================================================================
-- HarvestFlow - Track Notification Actor & Exclude Self-Notifications for Agents
-- Safe, idempotent migration. Run in Supabase SQL Editor after 0001-0007.
-- ============================================================================

alter table public.notifications
  add column if not exists actor_id uuid references public.profiles(id) on delete set null;

create index if not exists idx_notifications_actor
  on public.notifications (actor_id);

-- Automatically stamp auth.uid() as actor_id on user-triggered notifications
-- (Automated/reminder notifications keep actor_id = null so they always deliver)
create or replace function public.fn_set_notification_actor()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if new.actor_id is null and new.type <> 'harvest_reminder' then
    new.actor_id := auth.uid();
  end if;
  return new;
end;
$$;

drop trigger if exists trg_set_notification_actor on public.notifications;
create trigger trg_set_notification_actor
before insert on public.notifications
for each row execute function public.fn_set_notification_actor();

revoke all on function public.fn_set_notification_actor() from public, anon, authenticated;

notify pgrst, 'reload schema';
