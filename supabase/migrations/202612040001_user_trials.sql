alter table public.access_links add column if not exists trial_days integer;
alter table public.access_links add column if not exists trial_started_at timestamptz;
alter table public.access_links add column if not exists trial_until timestamptz;

create table if not exists public.user_trials (
  user_id uuid primary key references auth.users(id) on delete cascade,
  access_link_id uuid not null unique references public.access_links(id) on delete cascade,
  started_at timestamptz not null default now(),
  trial_until timestamptz not null
);

alter table public.user_trials enable row level security;
revoke all on public.user_trials from anon, authenticated;

create or replace function public.start_user_trial(
  p_user_id uuid,
  p_owner_id uuid,
  p_token_hash text,
  p_trial_days integer default 10
)
returns table(access_link_id uuid, trial_until timestamptz, created boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  existing_trial public.user_trials%rowtype;
  root_owner public.access_links%rowtype;
  new_link_id uuid;
  new_trial_until timestamptz;
begin
  if p_trial_days < 1 or p_trial_days > 30 then
    raise exception 'INVALID_TRIAL_LENGTH';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  select * into existing_trial from public.user_trials where user_id = p_user_id;
  if found then
    return query select existing_trial.access_link_id, existing_trial.trial_until, false;
    return;
  end if;

  select * into root_owner
  from public.access_links
  where id = p_owner_id and role = 'owner' and owner_id is null and active = true;
  if not found or (root_owner.paid_until is not null and root_owner.paid_until <= now()) then
    raise exception 'TRIAL_OWNER_UNAVAILABLE';
  end if;

  new_trial_until := now() + make_interval(days => p_trial_days);
  insert into public.access_links (
    token_hash, role, owner_id, paid_until, active, device_limit, user_id,
    trial_days, trial_started_at, trial_until
  ) values (
    p_token_hash, 'user', root_owner.id, new_trial_until, true, 3, p_user_id,
    p_trial_days, now(), new_trial_until
  ) returning id into new_link_id;

  insert into public.user_trials (user_id, access_link_id, started_at, trial_until)
  values (p_user_id, new_link_id, now(), new_trial_until);

  return query select new_link_id, new_trial_until, true;
end;
$$;

revoke all on function public.start_user_trial(uuid, uuid, text, integer) from public, anon, authenticated;
grant execute on function public.start_user_trial(uuid, uuid, text, integer) to service_role;
