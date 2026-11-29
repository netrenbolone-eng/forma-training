-- Hybrid search function for the AI book library.
-- Runs after 202611290000_forma_extensions.sql (requires pgvector extension).

create or replace function public.book_search(
  p_query text,
  p_query_embedding text,
  p_limit integer
)
returns table (
  id uuid,
  book_id uuid,
  chapter text,
  page integer,
  text text,
  chunk_index integer,
  score float8,
  book_title text,
  book_author text
)
language sql stable
set search_path = public
as $$
  with fts as (
    select bc.id, bc.book_id, bc.chapter, bc.page, bc.text, bc.chunk_index,
           ts_rank_cd(bc.text_search, plainto_tsquery('russian', p_query)) as score
    from public.book_chunks bc
    where bc.text_search @@ plainto_tsquery('russian', p_query)
    order by score desc
    limit p_limit * 2
  ),
  vec as (
    select bc.id, bc.book_id, bc.chapter, bc.page, bc.text, bc.chunk_index,
           (1 - (bc.embedding <=> p_query_embedding::vector)) as score
    from public.book_chunks bc
    where p_query_embedding is not null
      and bc.embedding is not null
    order by bc.embedding <=> p_query_embedding::vector
    limit p_limit * 2
  ),
  combined as (
    select * from fts
    union all
    select * from vec
  )
  select c.id, c.book_id, c.chapter, c.page, c.text, c.chunk_index,
         max(c.score) as score,
         b.title as book_title, b.author as book_author
  from combined c
  join public.books b on b.id = c.book_id
  group by c.id, c.book_id, c.chapter, c.page, c.text, c.chunk_index, b.title, b.author
  order by max(c.score) desc nulls last
  limit p_limit;
$$;

-- Private storage bucket for book originals (served only via Edge Functions/service role)
insert into storage.buckets (id, name, public) values ('books', 'books', false)
on conflict (id) do nothing;
