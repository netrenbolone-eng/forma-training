-- Fixes two service-role-only RPCs that never worked as called from the Edge Functions:
--  * They relied on auth.uid(), which is NULL under the service role. The verified user id is now
--    an explicit parameter, supplied by the Edge Function from the validated app session.
--  * redeem_program_invite assigned `(select l.* ...)` to a record variable and always failed with
--    "subquery must return only one column".
-- Also: the invite row is locked (single use under concurrency), other sessions of the user are
-- deactivated instead of deleted, and app_switch_role refuses links the user has no session/device on
-- instead of silently deactivating every session.

drop function if exists public.app_switch_role(uuid);
drop function if exists public.redeem_program_invite(text, text);

create or replace function public.app_switch_role(p_user_id uuid, p_link_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_link public.access_links%rowtype;
  v_device uuid;
begin
  if p_user_id is null then raise exception 'AUTH_REQUIRED'; end if;

  select * into v_link from public.access_links where id = p_link_id;
  if not found then raise exception 'LINK_NOT_FOUND'; end if;
  if not v_link.active then raise exception 'ACCESS_DISABLED'; end if;

  -- The user must already be bound to this link (existing session or registered device).
  select d.id into v_device from public.devices d
   where d.access_link_id = p_link_id and d.user_id = p_user_id
   order by d.last_seen_at desc limit 1;
  if v_device is null and not exists (
    select 1 from public.app_sessions s where s.user_id = p_user_id and s.access_link_id = p_link_id
  ) then
    raise exception 'LINK_NOT_AVAILABLE';
  end if;

  update public.app_sessions set is_active = false where user_id = p_user_id and is_active;

  update public.app_sessions
     set is_active = true, last_seen_at = now(), role = v_link.role
   where user_id = p_user_id and access_link_id = p_link_id;

  if not found then
    insert into public.app_sessions (user_id, access_link_id, device_id, last_seen_at, role)
    values (p_user_id, p_link_id, v_device, now(), v_link.role);
  end if;
end;
$$;

create or replace function public.redeem_program_invite(p_user_id uuid, p_token text, p_device_hash text)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inv public.program_invites%rowtype;
  v_link public.access_links%rowtype;
  v_device uuid;
  v_now timestamptz := now();
begin
  if p_user_id is null then raise exception 'AUTH_REQUIRED'; end if;

  -- Lock the invite so two concurrent redemptions cannot both succeed.
  select * into v_inv from public.program_invites
   where token_hash = public.sha256_hex(p_token) for update;
  if not found then raise exception 'INVITE_NOT_FOUND'; end if;
  if v_inv.used then raise exception 'INVITE_ALREADY_USED'; end if;
  if v_inv.revoked_at is not null then raise exception 'INVITE_REVOKED'; end if;
  if v_inv.expires_at <= v_now then raise exception 'INVITE_EXPIRED'; end if;
  if v_inv.client_link_id is null then raise exception 'INVITE_INVALID'; end if;

  -- Walk the ownership chain from the trainer up to the root owner; every link must be usable.
  select * into v_link from public.access_links where id = v_inv.trainer_link_id;
  if not found then raise exception 'TRAINER_LINK_INVALID'; end if;
  for i in 1..8 loop
    if not v_link.active then raise exception 'ACCESS_DISABLED'; end if;
    if v_link.paid_until is not null and v_link.paid_until <= v_now then raise exception 'ACCESS_EXPIRED'; end if;
    exit when v_link.owner_id is null;
    select * into v_link from public.access_links where id = v_link.owner_id;
    if not found then raise exception 'OWNER_CHAIN_INVALID'; end if;
  end loop;

  -- The client link itself must be active.
  select * into v_link from public.access_links where id = v_inv.client_link_id;
  if not found or not v_link.active then raise exception 'ACCESS_DISABLED'; end if;

  select d.id into v_device from public.devices d
   where d.access_link_id = v_inv.client_link_id and d.user_id = p_user_id limit 1;
  if v_device is null then
    select r.device_id into v_device
      from public.register_access_device(v_inv.client_link_id, p_user_id, public.sha256_hex(p_device_hash)) r;
  end if;

  -- Keep the user's other sessions (e.g. a trainer who also tests as a client); only switch the active one.
  update public.app_sessions set is_active = false where user_id = p_user_id and is_active;
  update public.app_sessions
     set is_active = true, last_seen_at = v_now, role = 'client'
   where user_id = p_user_id and access_link_id = v_inv.client_link_id;
  if not found then
    insert into public.app_sessions (user_id, access_link_id, device_id, last_seen_at, role)
    values (p_user_id, v_inv.client_link_id, v_device, v_now, 'client');
  end if;

  update public.programs set client_link_id = v_inv.client_link_id, updated_at = v_now where id = v_inv.program_id;
  update public.program_invites set used = true, used_by_user_id = p_user_id, used_at = v_now where id = v_inv.id;

  return json_build_object('program_id', v_inv.program_id, 'client_link_id', v_inv.client_link_id, 'role', 'client');
end;
$$;

revoke all on function public.app_switch_role(uuid, uuid) from public, anon, authenticated;
grant execute on function public.app_switch_role(uuid, uuid) to service_role;
revoke all on function public.redeem_program_invite(uuid, text, text) from public, anon, authenticated;
grant execute on function public.redeem_program_invite(uuid, text, text) to service_role;
