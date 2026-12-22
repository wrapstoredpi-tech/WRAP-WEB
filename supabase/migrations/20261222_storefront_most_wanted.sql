-- "Most Wanted" line-up on the home page, edited in web admin > Most Wanted.
-- One row (id = 1), same pattern as storefront_deal: everyone can read, active staff can update.
--
-- items is the ordered list of picks:
--   [{ "product_id": uuid, "photo_url": text, "cutout_url": text|null }]
-- cutout_url is only used while photo_url is still the product's main photo.
-- Picks whose product is hidden or deleted are skipped by the storefront.

create table if not exists public.storefront_most_wanted (
  id smallint primary key default 1 check (id = 1),
  title text not null default 'Most Wanted' check (char_length(btrim(title)) between 1 and 40),
  tagline text not null default 'The usual suspects.' check (char_length(tagline) <= 80),
  is_enabled boolean not null default true,
  items jsonb not null default '[]'::jsonb
    check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 40),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);

insert into public.storefront_most_wanted (id) values (1) on conflict (id) do nothing;

alter table public.storefront_most_wanted enable row level security;

drop policy if exists storefront_most_wanted_public_select on public.storefront_most_wanted;
create policy storefront_most_wanted_public_select on public.storefront_most_wanted
  for select to anon, authenticated using (true);

drop policy if exists storefront_most_wanted_staff_update on public.storefront_most_wanted;
create policy storefront_most_wanted_staff_update on public.storefront_most_wanted
  for update to authenticated
  using (public.is_active_staff()) with check (public.is_active_staff());

revoke all on public.storefront_most_wanted from public, anon, authenticated;
grant select (id, title, tagline, is_enabled, items, updated_at) on public.storefront_most_wanted to anon, authenticated;
grant update (title, tagline, is_enabled, items, updated_at) on public.storefront_most_wanted to authenticated;
