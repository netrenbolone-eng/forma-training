-- Public program links: allow viewing a published program without registration or subscription.
-- Additive migration: creates new tables, does not modify or delete existing data.
create table if not exists public.public_program_links (
  id uuid primary key default gen_random_uuid(),
  program_id uuid not null references public.programs(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists public_program_links_token_idx on public.public_program_links(token_hash);
create index if not exists public_program_links_program_idx on public.public_program_links(program_id);

alter table public.public_program_links enable row level security;
drop policy if exists public_program_links_read on public.public_program_links;
create policy public_program_links_read on public.public_program_links
  for select to anon, authenticated
  using (
    revoked_at is null
    and (expires_at is null or expires_at > now())
  );
grant select on public.public_program_links to anon;

-- Public comments on publicly shared programs. No account required.
create table if not exists public.public_comments (
  id uuid primary key default gen_random_uuid(),
  program_id uuid not null references public.programs(id) on delete cascade,
  author_name text not null check (length(author_name) between 1 and 100),
  text text not null check (length(text) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists public_comments_program_idx on public.public_comments(program_id, created_at desc);

alter table public.public_comments enable row level security;
drop policy if exists public_comments_read on public.public_comments;
create policy public_comments_read on public.public_comments
  for select to anon, authenticated
  using (true);
drop policy if exists public_comments_insert on public.public_comments;
create policy public_comments_insert on public.public_comments
  for insert to anon, authenticated
  with check (true);
grant select, insert on public.public_comments to anon, authenticated;
