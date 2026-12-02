# HarvestFlow / Nature Growers - 3-Tier Cascade Fulfillment Guide

This document describes the database migration, Edge Function updates, deployment steps, and verification checklist for the **3-Tier Cascade Fulfillment** workflow (`Own Farms -> Producteurs -> External Purchase Direct to Station`).

---

## 1. Architecture Summary

1. **Tier 1 - Own Farms (`farm_coordinator` - Juan)**
   - Allocates `0..quantity_kg` across company-owned farms (`farms.farm_type = 'own'`).
   - Can start own-farm harvests immediately while transferring any uncovered remainder (`forwarded_to_producer_kg`) to `producer_manager` (including a `0 kg` fast-forward).

2. **Tier 2 - Producteurs (`producer_manager` - Responsable Producteurs / Gestor de Productores)**
   - Manages external/rented farms (`farms.farm_type = 'producer'`).
   - Supports **partial splits**: allocate part of `forwarded_to_producer_kg` across Producer farms and forward the remaining kg (`forwarded_to_purchase_kg`) to `purchase_agent`, or fast-forward 100% of the budget.
   - Starts and tracks producer harvests (`30%..100%`) with Transport notifications and pickup reminders.

3. **Tier 3 - External Purchase (`purchase_agent` - Responsable Achats / Responsable de Compras)**
   - Procures `forwarded_to_purchase_kg` from external suppliers (`purchase_orders` table).
   - **Delivery Mode is always Supplier Direct to Station** (Transport is skipped for purchases).
   - Dispatched purchases notify `warehouse` (Station) immediately for arrival confirmation, and urgent sourcing shortfalls can be escalated to Commercial and Admin.

4. **Strict Order Completion Gate (`fn_try_complete_order`)**
   - An order is only marked `completed` when:
     - `own_kg + producer_kg + purchase_kg === order.quantity_kg` (for cascades; legacy full-allocation orders are unaffected), AND
     - All `farm_allocations` have reached `100%`, `pickup_done = true`, and `received_done = true`, AND
     - All `purchase_orders` have reached `status = 'received'`.

---

## 2. Supabase Deployment Steps

### Step 1: Apply SQL Migration `0006_cascade_sourcing.sql`
Run [`supabase/migrations/0006_cascade_sourcing.sql`](supabase/migrations/0006_cascade_sourcing.sql) in the **Supabase SQL Editor** (after verifying `0001_harvestflow_v1.sql` through `0005_maintenance_mode.sql` have already been applied).

This migration:
- Adds `producer_manager` and `purchase_agent` to `public.user_role`.
- Adds `farm_type` (`'own' | 'producer'`) to `public.farms` and backfills existing farms to `'own'`.
- Adds cascade columns to `public.orders` and `allocation_tier` to `public.farm_allocations`.
- Creates `public.purchase_orders` with RLS policies, `supabase_realtime` publication membership, and `trg_00_enforce_maintenance_mode` protection.
- Adds/updates RPCs (`rpc_save_order_allocations`, `rpc_producer_save_allocations`, `rpc_producer_start_harvesting`, `rpc_add_purchase_order`, `rpc_dispatch_purchase_to_station`, `rpc_delete_purchase_order`, `rpc_flag_purchase_shortfall`, `rpc_confirm_purchase_received`, `rpc_admin_add_farm`, `rpc_admin_update_farm`, and `fn_try_complete_order`).

> **Rollback Note:** If needed, back up `purchase_orders` first. Reverting schema changes can drop `purchase_orders` and new columns without affecting existing `0001..0005` data, though any orders already using Producteur/Purchase records should be preserved before dropping columns.

### Step 2: Redeploy Updated Edge Functions
Redeploy the following Edge Functions (CLI `supabase functions deploy <name>` or via Supabase Dashboard Edge Functions Editor):
1. `admin-manage-users` (`supabase/functions/admin-manage-users/index.ts`) - allows creating/updating `producer_manager` and `purchase_agent` user accounts.
2. `dispatch-web-push` (`supabase/functions/dispatch-web-push/index.ts`) - adds bilingual FR/ES Web Push templates for cascade forwards, direct-to-station dispatches, and shortfall alerts.
3. `dispatch-whatsapp` (`supabase/functions/dispatch-whatsapp/index.ts`) - adds matching WhatsApp notification templates.

### Step 3: Configure Farms & Users in Admin Management
1. Sign in as **Administrator** and open **Management -> Farms**.
   - Ensure owned farms are tagged **Own Farm / Ferme propre**.
   - Create or switch rented/partner farms to **Producteur** (`farmType = 'producer'`).
2. Open **Management -> Users** and create/assign accounts for `producer_manager` and `purchase_agent`.

---

## 3. Verification Checklist

- **Demo Mode (`DemoLoginView`)**:
  - Sign in as **Juan (Farm Coordinator)**, allocate part of an order on Own Farms, tick **Forward remainder to Producteurs**, and save.
  - Switch to **Sofía Benali (Producteur Manager)**, split the forwarded budget (allocate partial kg to Producer farm(s) + forward remainder to Purchases), and start Producer harvest.
  - Switch to **Amine Tazi (Purchase Agent)**, log a supplier purchase against the forwarded budget, and click **Save & Dispatch to Station**.
  - Switch to **Transport** and verify Producer farm allocations appear alongside Own farms (and Purchases do NOT appear in Transport).
  - Switch to **Station (`warehouse`)** and verify both collected farm loads and Direct Supplier deliveries appear for reception confirmation.
  - Verify the order only transitions to `completed` once 100% of Own, Producer, and Purchase quantities are received at Station.
- **Maintenance Mode Compatibility**:
  - Verify `purchase_orders` mutations and all new cascade RPCs are blocked for non-admin users when Maintenance Mode is active.
