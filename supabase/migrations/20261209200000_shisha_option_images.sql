-- Shisha / hookah category, and a picture per option (Explosive 420, 2026-12-09).
--
-- The owner sells Adalya and Amaren shisha tobacco in many flavours (39 and 125).
-- Each flavour is a product option (product_variants) so it has its own stock;
-- image_url lets the shop show that flavour's pack in the flavour picker.
-- Options are publicly readable (same as products), so no policy changes.

alter table public.product_variants
  add column if not exists image_url text
  check (image_url is null or length(image_url) between 1 and 1000);

comment on column public.product_variants.image_url is
  'Optional picture for this option (e.g. a flavour''s pack); the product''s own images are used when null.';

alter table public.products drop constraint if exists products_category_check;
alter table public.products add constraint products_category_check check (
  category in ('flower', 'edibles', 'joints', 'accessories', 'merchandise', 'shisha')
);
