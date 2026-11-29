-- Coach feedback and client activity.
-- Runs after 202611290002_books_search_func.sql.

create table if not exists public.coach_comments (
  id uuid primary key default gen_random_uuid(),
  client_link_id uuid not null references public.access_links(id) on delete cascade,
  workout_session_id uuid references public.workout_sessions(id) on delete set null,
  author_link_id uuid not null references public.access_links(id) on delete cascade,
  text text not null check (length(text) between 1 and 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists coach_comments_client_idx on public.coach_comments(client_link_id, created_at desc);
create index if not exists coach_comments_session_idx on public.coach_comments(workout_session_id);

alter table public.coach_comments enable row level security;
create policy coach_comments_read on public.coach_comments for select to authenticated
  using (
    public.app_access_is_valid() and (
      client_link_id = public.app_current_link_id()
      or public.app_owns_client(client_link_id)
    )
  );
create policy coach_comments_insert on public.coach_comments for insert to authenticated
  with check (
    public.app_access_is_valid() and public.app_current_role() in ('user','client')
    and (
      author_link_id = public.app_current_link_id()
      and (client_link_id = public.app_current_link_id() or public.app_owns_client(client_link_id))
    )
  );
grant select, insert on public.coach_comments to authenticated;
