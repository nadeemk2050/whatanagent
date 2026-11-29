-- ============================================================================
-- COSMETICS E-COMMERCE BACKEND - PostgreSQL schema (v1)
-- ----------------------------------------------------------------------------
-- Run once on the VPS:
--   createdb cosmetics
--   psql cosmetics -f cosmetics/db/schema.sql
--
-- Design notes
--  * The accounts app on the VPS is the source of truth for stock and price.
--    This database stores a copy plus everything the storefront owns (orders,
--    reviews, redirects).
--  * Orders freeze the price at the moment of ordering (order_items.*_snapshot)
--    so a later price change never rewrites history.
--  * Images carry provenance (source_url, source_kind, license_status) so a
--    placeholder can never quietly reach production.
-- ============================================================================

create extension if not exists pg_trgm;

-- ------------------------------------------------------------------ taxonomy
create table if not exists brands (
  id          bigserial primary key,
  slug        text not null unique,
  name        text not null,
  logo_key    text,
  intro       text,
  created_at  timestamptz not null default now()
);

create table if not exists categories (
  id           bigserial primary key,
  slug         text not null unique,
  name         text not null,
  parent_id    bigint references categories(id) on delete set null,
  seo_title    text,
  seo_desc     text,
  intro        text,
  position     int not null default 0,
  created_at   timestamptz not null default now()
);
create index if not exists categories_parent_idx on categories (parent_id);

-- ------------------------------------------------------------------ catalogue
create table if not exists products (
  id                bigserial primary key,
  sku               text unique,                    -- canonical SKU from accounts app
  slug              text not null unique,
  brand_id          bigint references brands(id) on delete set null,
  title             text not null,
  subtitle          text,
  description       text,                           -- HTML, sanitised when rendered
  how_to_use        text,
  ingredients       text,
  country_of_origin text,
  barcode           text,
  product_type      text,                           -- serum | foundation | toner ...
  concerns          text[] not null default '{}',   -- acne, pigmentation, hydration ...
  skin_types        text[] not null default '{}',   -- oily, dry, sensitive ...
  status            text not null default 'draft'
                    check (status in ('draft', 'active', 'archived')),
  published_at      timestamptz,
  updated_at        timestamptz not null default now(),
  created_at        timestamptz not null default now(),
  search_tsv        tsvector
);
create index if not exists products_brand_idx   on products (brand_id);
create index if not exists products_status_idx  on products (status, published_at desc nulls last);
create index if not exists products_tsv_idx     on products using gin (search_tsv);
create index if not exists products_title_trgm  on products using gin (title gin_trgm_ops);

create table if not exists product_categories (
  product_id  bigint not null references products(id) on delete cascade,
  category_id bigint not null references categories(id) on delete cascade,
  primary key (product_id, category_id)
);

create table if not exists variants (
  id            bigserial primary key,
  product_id    bigint not null references products(id) on delete cascade,
  sku           text unique,
  shade         text,
  size          text,                               -- '30ml', '250g'
  price         integer not null check (price >= 0), -- whole PKR
  compare_at    integer check (compare_at is null or compare_at >= price),
  stock_status  text not null default 'in_stock'
                check (stock_status in ('in_stock', 'low', 'out')),
  stock_qty     integer,
  barcode       text,
  position      int not null default 0,
  updated_at    timestamptz not null default now()
);
create index if not exists variants_product_idx on variants (product_id);

create table if not exists product_images (
  id             bigserial primary key,
  product_id     bigint not null references products(id) on delete cascade,
  storage_key    text not null,                     -- e.g. pet-bottle-scrap-900.webp
  alt            text,
  width          int,
  height         int,
  position       int not null default 0,
  source_url     text,
  source_kind    text not null default 'placeholder'
                 check (source_kind in ('own_photo', 'brand_kit', 'supplier', 'placeholder')),
  license_status text not null default 'pending'
                 check (license_status in ('cleared', 'pending', 'replace_before_launch')),
  created_at     timestamptz not null default now()
);
create index if not exists product_images_product_idx on product_images (product_id);

-- --------------------------------------------------------------------- orders
create table if not exists orders (
  id              bigserial primary key,
  public_id       text not null unique,              -- CS-20261128-0001
  idempotency_key text unique,                       -- from the client, prevents double submit
  customer_name   text not null,
  phone           text not null,
  email           text,
  city            text,
  address         text,
  note            text,
  channel         text not null default 'web' check (channel in ('web', 'whatsapp', 'wholesale')),
  payment_pref    text not null default 'cod' check (payment_pref in ('cod', 'bank')),
  subtotal        integer not null check (subtotal >= 0),
  shipping        integer not null default 0,
  total           integer not null check (total >= 0),
  status          text not null default 'new'
                  check (status in ('new','contacted','confirmed','packed','shipped','delivered','cancelled')),
  source          jsonb,                              -- utm, referrer, device
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists orders_status_idx  on orders (status, created_at desc);
create index if not exists orders_phone_idx   on orders (phone);

create table if not exists order_items (
  id                   bigserial primary key,
  order_id             bigint not null references orders(id) on delete cascade,
  variant_id           bigint references variants(id) on delete set null,
  sku_snapshot         text,
  title_snapshot       text not null,
  shade_snapshot       text,
  size_snapshot        text,
  qty                  integer not null check (qty > 0),
  unit_price_snapshot  integer not null check (unit_price_snapshot >= 0),
  line_total           integer not null check (line_total >= 0)
);
create index if not exists order_items_order_idx on order_items (order_id);

-- -------------------------------------------------------------------- reviews
create table if not exists reviews (
  id              bigserial primary key,
  product_id      bigint not null references products(id) on delete cascade,
  order_public_id text,
  author          text,
  rating          smallint not null check (rating between 1 and 5),
  body            text,
  photo_key       text,
  status          text not null default 'pending'
                  check (status in ('pending', 'approved', 'rejected')),
  created_at      timestamptz not null default now()
);
create index if not exists reviews_product_idx on reviews (product_id, status);

-- ------------------------------------------------------------------ migration
-- Holds the 301 map when an old domain (pages, products, collections) is retired.
create table if not exists redirects (
  id        bigserial primary key,
  from_path text not null unique,
  to_path   text not null,
  code      integer not null default 301,
  note      text
);

-- ------------------------------------------------------------------- sync log
create table if not exists sync_runs (
  id            bigserial primary key,
  source        text not null,                       -- 'accounts-app' | 'csv'
  started_at    timestamptz not null default now(),
  finished_at   timestamptz,
  items_seen    integer not null default 0,
  items_changed integer not null default 0,
  ok            boolean,
  message       text
);

-- ------------------------------------------------------- search vector upkeep
create or replace function products_tsv_refresh() returns trigger as $$
begin
  new.search_tsv :=
    setweight(to_tsvector('simple', coalesce(new.title, '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(new.subtitle, '')), 'B') ||
    setweight(to_tsvector('simple', coalesce(new.product_type, '')), 'C');
  new.updated_at := now();
  return new;
end $$ language plpgsql;

drop trigger if exists products_tsv_trg on products;
create trigger products_tsv_trg
  before insert or update of title, subtitle, product_type
  on products for each row execute function products_tsv_refresh();

-- ------------------------------------------------------- publish gate (query)
-- Run before launch; must return zero rows or you are publishing placeholders.
--   select p.slug, i.source_kind, i.license_status
--   from products p join product_images i on i.product_id = p.id
--   where p.status = 'active'
--     and (i.source_kind = 'placeholder' or i.license_status <> 'cleared');
