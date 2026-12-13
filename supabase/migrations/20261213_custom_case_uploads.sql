-- Custom printed case ("Build your own case", /customise)
-- 1. Order lines can carry the storage path of the customer's photo.
-- 2. Private bucket for those photos. Uploads happen only through signed upload
--    URLs minted by /api/custom-case/upload-url (service role); there is no
--    anon/authenticated INSERT policy on purpose.
-- 3. Active staff can read the photos (admin order view uses signed URLs from the API).

alter table public.online_order_items
  add column if not exists custom_image_path text;

comment on column public.online_order_items.custom_image_path is
  'Path in storage bucket custom-case-uploads of the photo to print (custom cases only).';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('custom-case-uploads', 'custom-case-uploads', false, 15728640, array['image/jpeg', 'image/png'])
on conflict (id) do nothing;

drop policy if exists custom_case_uploads_staff_read on storage.objects;
create policy custom_case_uploads_staff_read
  on storage.objects for select to authenticated
  using (bucket_id = 'custom-case-uploads' and public.is_active_staff());
