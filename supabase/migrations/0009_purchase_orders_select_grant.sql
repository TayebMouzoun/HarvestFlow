-- ============================================================================
-- HarvestFlow - Ensure Authenticated SELECT Grant on purchase_orders
-- Safe, idempotent migration. Run in Supabase SQL Editor after 0006.
-- ============================================================================

grant select on public.purchase_orders to authenticated, service_role;

notify pgrst, 'reload schema';
