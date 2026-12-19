-- Deal of the Day: allow several pinned products.
-- product_ids holds the pinned products in display order (empty = daily rotation).
-- product_id is kept and set to the first pinned product so older cached
-- storefront code keeps working during the switch.

alter table public.storefront_deal
  add column if not exists product_ids uuid[] not null default '{}';

update public.storefront_deal
set product_ids = array[product_id]
where product_id is not null and cardinality(product_ids) = 0;

grant select (product_ids) on public.storefront_deal to anon, authenticated;
grant update (product_ids) on public.storefront_deal to authenticated;
