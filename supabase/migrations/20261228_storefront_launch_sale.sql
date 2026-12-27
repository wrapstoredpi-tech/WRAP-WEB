-- Launch sale ("any 3 for ₹999"), edited in web admin > Launch sale.
-- One row (id = 1), same pattern as storefront_most_wanted: everyone can read, active staff can update.
--
-- The price rule itself lives in public.product_offers (a bundle_price offer limited to
-- the picked products). That keeps checkout pricing on the engine the server already
-- re-checks. This row only holds what the offer table cannot: the search word that opens
-- the sale page, the page heading, and which offer row is the sale.

create table if not exists public.storefront_launch_sale (
  id smallint primary key default 1 check (id = 1),
  title text not null default 'WrapStore launch sale' check (char_length(btrim(title)) between 2 and 60),
  search_word text not null default '2027' check (search_word ~ '^\S{2,20}$'),
  offer_id uuid references public.product_offers (id) on delete set null,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);

insert into public.storefront_launch_sale (id) values (1) on conflict (id) do nothing;

alter table public.storefront_launch_sale enable row level security;

drop policy if exists storefront_launch_sale_public_select on public.storefront_launch_sale;
create policy storefront_launch_sale_public_select on public.storefront_launch_sale
  for select to anon, authenticated using (true);

drop policy if exists storefront_launch_sale_staff_update on public.storefront_launch_sale;
create policy storefront_launch_sale_staff_update on public.storefront_launch_sale
  for update to authenticated
  using (public.is_active_staff()) with check (public.is_active_staff());

revoke all on public.storefront_launch_sale from public, anon, authenticated;
grant select (id, title, search_word, offer_id, updated_at) on public.storefront_launch_sale to anon, authenticated;
grant update (title, search_word, offer_id, updated_at) on public.storefront_launch_sale to authenticated;
