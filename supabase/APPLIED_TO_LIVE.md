# Migrations applied to live (project ppwpedkqlgjvdosxabtf)

The repo SQL files were historically hand-run and do not all match live. This log records what was applied by migration name, and what was deliberately skipped.

| Date | Live migration name | Source file | Notes |
|---|---|---|---|
| 2026-12-13 | pos_billing_atomic_20261203 | wrapstore-schema/database | finalize_pos_invoice |
| 2026-12-13 | pos_inventory_integrity_stock_rpcs_20261203 | wrapstore-schema/database | Views and sell_combo sections skipped on purpose |
| 2026-12-13 | phase1_security_lockdown_20261213 | 20261213_phase1_security_lockdown.sql | |
| 2026-12-13 | backfill_online_user_for_pre_router_customers | 20261213_phase1b_... | 9 customers |
| 2026-12-13 | phase1_function_hygiene_20261213 | 20261213_phase1b_... | |
| 2026-12-13 | order_management_fulfillment_and_refunds_20261203 | 20261203_order_management_fulfillment_and_refunds.sql | Sections 1-5 only. The final `products_with_availability` view rewrite was skipped: live view uses explicit columns with `available = current_stock - reserved_stock`, and the `p.*` rewrite would change it. Added `REVOKE EXECUTE` on the history trigger function from PUBLIC/anon/authenticated. Verified: transition/cancel/refund RPCs are SECURITY DEFINER, service_role only; history table has RLS; trigger `trg_online_orders_record_status_history` present. |
| 2026-12-13 | bestsellers_and_favourites_20261213 | 20261213_bestsellers_and_favourites_live.sql | get_bestsellers (anon-callable, search_path '', limit capped at 50, excludes cancelled/refunded) and customer_favourites (owner-only RLS incl. UPDATE for upsert). Verified as anon and as a customer. |

Rollback reference for the lockdown: `/mnt/project-files/audit/pre-lockdown-snapshot-2026-12-13.sql` (project files, not in git).
| 2026-12-13 | storefront_deal_of_the_day_20261213 | 20261213_storefront_deal_of_the_day.sql | One-row `storefront_deal` table for the Deal of the Day pin (user approved). Public select, active-staff update only (column grant on product_id/updated_at/updated_by). Verified anon PATCH is refused. Seeded with Leather Ferrari Case, the product the admin had pinned in their browser. |
| 2026-12-13 | custom_case_uploads_20261213 | 20261213_custom_case_uploads.sql | User approved. Adds online_order_items.custom_image_path, private bucket custom-case-uploads (15 MB, jpeg/png, no anon/auth insert; uploads only via signed URLs from /api/custom-case/upload-url), staff-only read policy. Verified: bucket private, 15 MB, jpeg/png; one policy (staff select). |
| 2026-12-21 | product_offers_20261221 | 20261221_product_offers.sql | User approved ("push the code to live"). Adds `product_offers` (anon/authenticated read active rows only; writes via service role in /api/admin/coupons?kind=offers), `online_orders.offer_discount_amount` + `applied_offers`, `online_order_items.offer_discount`. Pricing is in shared/offerEngine.js, re-run server-side in create-order. |
| 2026-12-22 | phone_only_customers_20261222 | 20261222_phone_only_customers.sql | User approved ("merge it"). `online_user.email` is now optional; the signup trigger stores +91 numbers as 10 digits; the email guard is NULL-safe. Verified on live in a rolled-back test: phone-only and email signups both create a customer row, and changing the email directly is refused. |
| 2026-12-22 | storefront_most_wanted_20261222 | 20261222_storefront_most_wanted.sql | User approved ("Yes, go live" card and the Supabase prompt). One-row `storefront_most_wanted` table for the home page line-up: public select, active-staff update only (column grants). Verified on live: anon can read the row, anon PATCH is refused. |
