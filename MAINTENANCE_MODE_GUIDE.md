# HarvestFlow - Maintenance Mode Guide (Deployment, Security & Rollback)

This document describes the Administrator-controlled **Maintenance Mode** implemented in HarvestFlow / Nature Growers.

---

## 1. Architecture Overview

### Database & Security (`supabase/migrations/0005_maintenance_mode.sql`)
- **Central State (`public.app_settings`)**:
  - `maintenance_mode boolean not null default false`
  - `maintenance_enabled_at timestamptz`
  - `maintenance_enabled_by uuid references public.profiles(id)`
- **Database-Level Enforcement (`public.fn_enforce_maintenance_mode()`)**:
  - Attached as `BEFORE INSERT OR UPDATE OR DELETE` trigger (`trg_00_enforce_maintenance_mode`) across all business and configuration tables (`orders`, `farm_allocations`, `harvest_progress_events`, `farms`, `harvest_progress_steps`, `app_settings`, `notifications`, `notification_reads`, `order_events`).
  - When `maintenance_mode = true`, any non-admin mutation (including already signed-in sessions or direct RPC calls) is immediately rejected with `MAINTENANCE_MODE_ACTIVE`.
  - Trusted backend jobs (`service_role`, `postgres`) and active `admin` accounts remain allowed.
  - Authentication (`profiles` select/language updates) and `SELECT` queries on `app_settings` remain preserved so users can sign in, view the maintenance screen, and auto-return when maintenance ends.
- **Admin-Only RPC (`public.rpc_admin_set_maintenance_mode(p_enabled boolean)`)**:
  - Verifies active `admin` role via `auth.uid()`.
  - Toggles `app_settings.maintenance_mode` and records an audit trail entry in `order_events` (`admin_maintenance_enabled` / `admin_maintenance_disabled`).

### Frontend (`React + Supabase Realtime`)
- **Admin Controls (`src/features/admin/AdminView.tsx`)**:
  - Located under **Gestion -> Paramètres** (`Maintenance Mode` card) with an explicit confirmation modal before toggling ON or OFF.
- **Admin Indicator (`src/components/layout/AppShell.tsx`)**:
  - Persistent **"Mode Maintenance Actif"** top banner visible to Administrators whenever Maintenance Mode is ON, with one-click navigation to Settings or Disable action.
- **Full-Screen Maintenance Screen (`src/components/shared/MaintenanceScreen.tsx` & `src/App.tsx`)**:
  - Replaces the normal workspace for all non-admin roles (`commercial`, `farm_coordinator`, `transport`, `warehouse`, `viewer`).
  - Features an animated tractor mascot, bilingual FR/ES messages (`Oups {{name}} ! Tayeb fait une petite mise à jour !`), real-time auto-return, manual refresh button, and account switch / sign-out button.
- **Real-Time Propagation (`src/context/HarvestFlowContext.tsx`)**:
  - Instant propagation via Supabase Realtime (`postgres_changes` on `app_settings`), plus window focus/visibility sync and a 12-second fallback poll while on the Maintenance Screen (for mobile browsers that pause WebSockets when locked).

---

## 2. Deployment Instructions

### Step 1 - Apply the SQL Migration in Supabase
1. Open your Supabase Dashboard -> **SQL Editor -> + New query**.
2. Open [`supabase/migrations/0005_maintenance_mode.sql`](./supabase/migrations/0005_maintenance_mode.sql), copy the entire file, paste it into the editor, and click **Run**.
3. Verify the migration succeeded with **Success. No rows returned**.
4. *(Optional verification)* Run:
   ```sql
   select singleton, maintenance_mode, maintenance_enabled_at
   from public.app_settings;
   ```
   Confirm `maintenance_mode` is `false`.

### Step 2 - Deploy the Updated Frontend
1. Verify build locally:
   ```bash
   npm run build
   ```
2. Commit and push to `main` (Cloudflare Pages / hosting will build `dist/` automatically), or deploy `dist/` manually.

---

## 3. Verification Checklist

1. **Admin Toggle**: Sign in as `admin` -> **Gestion -> Paramètres** -> toggle **Mode Maintenance ON** and confirm.
2. **Admin Banner**: Verify the **"Mode Maintenance Actif"** banner appears at the top of the Admin interface and all Admin tabs remain accessible.
3. **Non-Admin Screen & Auto-Lock**:
   - On a second device/browser signed in as any non-admin (`commercial`, `farm_coordinator`, `transport`, `warehouse`, `viewer`), confirm the UI switches immediately to the full-screen Maintenance Screen in the user's language (FR or ES).
   - Refresh the non-admin browser: confirm it stays on the Maintenance Screen without flashing operational data.
4. **Database Enforcement**:
   - Attempt a non-admin RPC call (or click an action right before Realtime sync) while maintenance is ON: Supabase raises `MAINTENANCE_MODE_ACTIVE` and rejects the write.
5. **Auto-Return**:
   - Toggle **Mode Maintenance OFF** from the Admin interface -> confirm non-admin clients automatically return to the application and display a confirmation toast.

---

## 4. Rollback Procedure

### Emergency Disable (Keep Feature Installed)
If Admins are temporarily unavailable or you want to immediately reopen the app from Supabase SQL Editor:
```sql
update public.app_settings
set maintenance_mode = false,
    maintenance_enabled_at = null,
    maintenance_enabled_by = null,
    updated_at = now()
where singleton = true;
```

### Full Database Rollback (Remove Migration Objects)
To completely remove the database triggers, RPC, helper function, and columns without touching any business data:
```sql
do $$
declare
  v_table text;
  v_tables text[] := array[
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
  foreach v_table in array v_tables
  loop
    execute format('drop trigger if exists trg_00_enforce_maintenance_mode on public.%I', v_table);
  end loop;
end $$;

drop function if exists public.rpc_admin_set_maintenance_mode(boolean);
drop function if exists public.fn_enforce_maintenance_mode();
drop function if exists public.is_maintenance_mode();

alter table public.app_settings
  drop column if exists maintenance_enabled_by,
  drop column if exists maintenance_enabled_at,
  drop column if exists maintenance_mode;
```
And revert the frontend commit on Git (`git revert <commit-sha>`).
