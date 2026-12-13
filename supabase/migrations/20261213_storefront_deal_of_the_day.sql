-- Deal of the Day pin, shared by every visitor.
-- Before this, the admin "Pin Deal" button only saved to the admin's own browser
-- (localStorage), so customers never saw the pinned deal.
-- One row (id = 1). product_id NULL means "rotate daily among discounted products".

create table if not exists public.storefront_deal (
  id smallint primary key default 1 check (id = 1),
  product_id uuid references public.products(id) on delete set null,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);

insert into public.storefront_deal (id, product_id) values (1, null)
on conflict (id) do nothing;

alter table public.storefront_deal enable row level security;

drop policy if exists storefront_deal_public_select on public.storefront_deal;
create policy storefront_deal_public_select on public.storefront_deal
  for select to anon, authenticated using (true);

drop policy if exists storefront_deal_staff_update on public.storefront_deal;
create policy storefront_deal_staff_update on public.storefront_deal
  for update to authenticated
  using (public.is_active_staff()) with check (public.is_active_staff());

revoke all on public.storefront_deal from anon, authenticated;
grant select on public.storefront_deal to anon, authenticated;
grant update (product_id, updated_at, updated_by) on public.storefront_deal to authenticated;
