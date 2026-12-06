#!/usr/bin/env bash
# Integration test: applies supabase/migrations to a DISPOSABLE local PostgreSQL
# (fresh install + legacy rate-limit schemas) and checks permissions and rate-limit behaviour.
# Never point this at staging/production. Requires a local server and a superuser:
#   PGHOST=/tmp/pg PGPORT=5433 PGUSER=postgres npm run test:db
set -uo pipefail
cd "$(dirname "$0")/.."
: "${PGHOST:?set PGHOST (socket dir or localhost)}"; : "${PGUSER:=postgres}"; export PGHOST PGUSER
case "$PGHOST" in /*|localhost|127.0.0.1) ;; *) echo "Refusing non-local PGHOST=$PGHOST"; exit 2;; esac
M=supabase/migrations; FAIL=0
q()  { psql -q -At -v ON_ERROR_STOP=1 "$@"; }
ok() { echo "  ok   $1"; }
bad(){ echo "  FAIL $1"; FAIL=1; }
expect() { [ "$2" = "$3" ] && ok "$1" || bad "$1 (expected '$3', got '$2')"; }

bootstrap() { # $1 = db
  q -d "$1" <<'SQL' >/dev/null
do $$ begin
 if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
 if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
 if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema if not exists auth;
create table if not exists auth.users(id uuid primary key default gen_random_uuid());
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
create schema if not exists storage;
create table if not exists storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table if not exists storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text);
grant usage on schema public, auth to anon, authenticated, service_role;
SQL
}
newdb() { q -d postgres -c "drop database if exists $1" -c "create database $1" >/dev/null; bootstrap "$1"; }
apply() { # db file
  psql -q -v ON_ERROR_STOP=1 -1 -d "$1" -f "$2" >/dev/null 2>/tmp/pgtest.err || { echo "    $(grep -m1 -i error /tmp/pgtest.err)"; return 1; }
}
upto() { for f in $(ls $M/*.sql | sort); do [[ "$(basename $f)" > "$1" ]] && break; apply "$2" "$f" || return 1; done; }

legacy_case() { # name, create-table sql, seed sql
  echo "== legacy: $1"; local db="pgt_$1"; newdb "$db"
  upto 202612050001_public_program_links.sql "$db" || { bad "base migrations"; return; }
  q -d "$db" -c "$2" -c "$3" >/dev/null
  apply "$db" $M/202612050002_public_comment_security_fixes.sql && ok "002 applies on legacy table" || bad "002 applies on legacy table"
  apply "$db" $M/202612050003_public_comment_rate_limit_migration.sql && ok "003 applies" || bad "003 applies"
  expect "archive holds legacy rows" "$(q -d $db -c "select coalesce(sum((xpath('/row/c/text()', query_to_xml('select count(*) c from public.'||quote_ident(table_name), false, true, '')))[1]::text::int),0) from information_schema.tables where table_name like 'public_comment_rate_limits_legacy_archive_%'")" "$4"
  local r=""; for i in 1 2 3 4 5 6; do r+="$(q -d $db -c "select allowed from public.check_and_increment_comment_rate_limit('t','s')")"; done
  expect "6 calls same sender -> 5 allowed then blocked" "$r" "tttttf"
  apply "$db" $M/202612050003_public_comment_rate_limit_migration.sql && ok "003 re-run" || bad "003 re-run"
  expect "re-run created no 2nd archive" "$(q -d $db -c "select count(*) from information_schema.tables where table_name like 'public_comment_rate_limits_legacy_archive_%'")" "1"
}

echo "== fresh install"; newdb pgt_fresh
upto 999999 pgt_fresh && ok "all migrations apply on empty DB" || bad "all migrations apply on empty DB"
D=pgt_fresh
expect "anon cannot read rate limits" "$(q -d $D -c "set role anon; select 1 from public.public_comment_rate_limits" 2>&1 | grep -c 'permission denied')" "1"
expect "authenticated cannot read public_comments" "$(q -d $D -c "set role authenticated; select 1 from public.public_comments" 2>&1 | grep -c 'permission denied')" "1"
expect "anon cannot read public_program_links" "$(q -d $D -c "set role anon; select 1 from public.public_program_links" 2>&1 | grep -c 'permission denied')" "1"
expect "anon cannot execute rate-limit RPC" "$(q -d $D -c "set role anon; select * from public.check_and_increment_comment_rate_limit('a','b')" 2>&1 | grep -c 'permission denied')" "1"
expect "authenticated cannot execute rate-limit RPC" "$(q -d $D -c "set role authenticated; select * from public.check_and_increment_comment_rate_limit('a','b')" 2>&1 | grep -c 'permission denied')" "1"
expect "service_role can execute RPC" "$(q -d $D -c "set role service_role; select allowed from public.check_and_increment_comment_rate_limit('a','b')")" "t"
expect "empty hash denied" "$(q -d $D -c "select allowed from public.check_and_increment_comment_rate_limit('','b')")" "f"
expect "bad window rejected" "$(q -d $D -c "select * from public.check_and_increment_comment_rate_limit('a','b',0)" 2>&1 | grep -c 'window_minutes')" "1"
r=""; for i in 1 2 3 4 5 6; do r+="$(q -d $D -c "select allowed from public.check_and_increment_comment_rate_limit('tk','s1')")"; done
expect "per-sender limit 5" "$r" "tttttf"
expect "rejected request records no event" "$(q -d $D -c "select count(*) from public.public_comment_rate_limits where token_hash='tk'")" "5"
expect "other sender still allowed" "$(q -d $D -c "select allowed from public.check_and_increment_comment_rate_limit('tk','s2')")" "t"
q -d $D -c "update public.public_comment_rate_limits set created_at = clock_timestamp() - interval '10 minutes' where token_hash='tk' and sender_hash='s1'" >/dev/null
expect "event exactly >=10 min old expires" "$(q -d $D -c "select allowed from public.check_and_increment_comment_rate_limit('tk','s1')")" "t"
expect "expired events cleaned" "$(q -d $D -c "select count(*) from public.public_comment_rate_limits where token_hash='tk' and created_at <= clock_timestamp() - interval '10 minutes'")" "0"
# concurrency: 40 parallel calls, limit per token 30 -> exactly 30 allowed
for i in $(seq 1 40); do ( q -d $D -c "select allowed from public.check_and_increment_comment_rate_limit('cc','snd$i',10,100,30)" > /tmp/pgc.$i ) & done; wait
expect "40 concurrent calls, token limit 30 -> exactly 30 allowed" "$(cat /tmp/pgc.* | grep -c '^t$')" "30"; rm -f /tmp/pgc.*


echo "== RLS isolation (profiles, sessions, set_logs)"
q -d $D <<'SQL' >/dev/null
insert into auth.users(id) values
 ('00000000-0000-0000-0000-0000000000a1'),('00000000-0000-0000-0000-0000000000a2'),
 ('00000000-0000-0000-0000-0000000000a3'),('00000000-0000-0000-0000-0000000000a4'),('00000000-0000-0000-0000-0000000000a5');
insert into access_links(id,token_hash,role,owner_id,active,user_id) values
 ('10000000-0000-0000-0000-000000000001','h1','owner',null,true,'00000000-0000-0000-0000-0000000000a1'),
 ('10000000-0000-0000-0000-000000000002','h2','user','10000000-0000-0000-0000-000000000001',true,'00000000-0000-0000-0000-0000000000a2'),
 ('10000000-0000-0000-0000-000000000003','h3','client','10000000-0000-0000-0000-000000000002',true,'00000000-0000-0000-0000-0000000000a3'),
 ('10000000-0000-0000-0000-000000000004','h4','client','10000000-0000-0000-0000-000000000002',true,'00000000-0000-0000-0000-0000000000a4'),
 ('10000000-0000-0000-0000-000000000005','h5','user','10000000-0000-0000-0000-000000000001',true,'00000000-0000-0000-0000-0000000000a5');
insert into devices(access_link_id,device_hash,user_id) select id,'dh'||left(id::text,8),user_id from access_links;
insert into app_sessions(user_id,access_link_id,device_id) select l.user_id,l.id,d.id from access_links l join devices d on d.access_link_id=l.id;
insert into profiles(id,full_name,email) select id,'n','m'||right(id::text,2)||'@x.io' from auth.users;
insert into exercises(id,name_ru,name_latin,primary_muscles,view,category) values ('20000000-0000-0000-0000-000000000001','t','t','{}','front','x');
insert into set_logs(client_link_id,event_id,exercise_id,weight_kg,reps) values
 ('10000000-0000-0000-0000-000000000003','ev1','20000000-0000-0000-0000-000000000001',50,5),
 ('10000000-0000-0000-0000-000000000004','ev2','20000000-0000-0000-0000-000000000001',60,6);
SQL
as_user() { q -d $D -c "select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000$1',false)" -c "set role authenticated" -c "$2" 2>&1 | tail -1; }
ids='select coalesce(string_agg(right(id::text,2),$$,$$ order by id),$$-$$) from public.profiles'
expect "owner reads self + direct users only"       "$(as_user a1 "$ids")" "a1,a2,a5"
expect "trainer reads own owner, self, own clients" "$(as_user a2 "$ids")" "a1,a2,a3,a4"
expect "client reads trainer + self, not siblings"  "$(as_user a3 "$ids")" "a2,a3"
expect "anon cannot read profiles"                  "$(q -d $D -c "set role anon; select 1 from public.profiles" 2>&1 | grep -c 'permission denied')" "1"
logs='select coalesce(string_agg(right(client_link_id::text,1),$$,$$ order by event_id),$$-$$) from set_logs'
expect "client X sees only own set_logs"            "$(as_user a3 "$logs")" "3"
expect "trainer sees both clients' set_logs"        "$(as_user a2 "$logs")" "3,4"
expect "stranger user sees no set_logs"             "$(as_user a5 "$logs")" "-"
expect "client cannot write set_log for another client" "$(as_user a3 "insert into set_logs(client_link_id,event_id,exercise_id,weight_kg,reps) values ('10000000-0000-0000-0000-000000000004','evX','20000000-0000-0000-0000-000000000001',1,1)" | grep -c 'row-level security')" "1"
expect "offline-queue upsert (ON CONFLICT event_id DO NOTHING) is idempotent" "$(as_user a3 "insert into set_logs(client_link_id,event_id,exercise_id,weight_kg,reps) values ('10000000-0000-0000-0000-000000000003','ev1','20000000-0000-0000-0000-000000000001',50,5) on conflict (event_id) do nothing" | grep -c ERROR)" "0"


echo "== service-role RPCs (invite redeem, role switch)"
T=10000000-0000-0000-0000-000000000002; C=10000000-0000-0000-0000-000000000003; C2=10000000-0000-0000-0000-000000000004
U3=00000000-0000-0000-0000-0000000000a3
svc() { q -d $D -c "set role service_role" -c "$1" 2>&1 | grep -v '^SET$' | tr '\n' ' '; }
q -d $D -c "insert into programs(id,trainer_link_id,client_link_id,title) values ('30000000-0000-0000-0000-000000000001','$T','$C2','P')" >/dev/null
q -d $D -c "insert into program_invites(program_id,trainer_link_id,client_link_id,expires_at,token_hash) values ('30000000-0000-0000-0000-000000000001','$T','$C',now()+interval '1 day',public.sha256_hex('tok1')),('30000000-0000-0000-0000-000000000001','$T','$C',now()+interval '1 day',public.sha256_hex('tok2'))" >/dev/null
expect "redeem returns the client role"            "$(svc "select public.redeem_program_invite('$U3','tok1','devhash1')::jsonb->>'role'" | tr -d ' ')" "client"
expect "redeem marks invite used and assigns program" "$(q -d $D -c "select (select used from program_invites where token_hash=public.sha256_hex('tok1')) and (select client_link_id from programs)='$C'")" "t"
expect "second redeem is rejected"                 "$(svc "select public.redeem_program_invite('$U3','tok1','devhash1')" | grep -c INVITE_ALREADY_USED)" "1"
expect "redeem without a user id is rejected"      "$(svc "select public.redeem_program_invite(null,'tok2','d')" | grep -c AUTH_REQUIRED)" "1"
for i in $(seq 1 10); do ( q -d $D -c "set role service_role" -c "select public.redeem_program_invite('$U3','tok2','devhash1')" >/tmp/rd.$i 2>&1 ) & done; wait
expect "10 concurrent redeems of one invite -> exactly 1 success" "$(cat /tmp/rd.* | grep -c program_id)" "1"; rm -f /tmp/rd.*
q -d $D -c "update app_sessions set is_active=false where user_id='$U3'" >/dev/null
svc "select public.app_switch_role('$U3','$C')" >/dev/null
expect "switch to own link activates the session"  "$(q -d $D -c "select count(*) from app_sessions where user_id='$U3' and is_active")" "1"
expect "switch to a link the user is not bound to fails" "$(svc "select public.app_switch_role('$U3','$T')" | grep -c LINK_NOT_AVAILABLE)" "1"
expect "failed switch keeps the active session"    "$(q -d $D -c "select count(*) from app_sessions where user_id='$U3' and is_active")" "1"
expect "authenticated cannot execute app_switch_role"  "$(q -d $D -c "set role authenticated; select public.app_switch_role('$U3','$C')" 2>&1 | grep -c 'permission denied')" "1"
expect "authenticated cannot execute redeem_program_invite" "$(q -d $D -c "set role authenticated; select public.redeem_program_invite('$U3','x','y')" 2>&1 | grep -c 'permission denied')" "1"
expect "authenticated cannot execute register_access_device" "$(q -d $D -c "set role authenticated; select * from public.register_access_device('$C','$U3','z')" 2>&1 | grep -c 'permission denied')" "1"
expect "anon cannot execute start_user_trial"      "$(q -d $D -c "set role anon; select * from public.start_user_trial('$U3','$T','h',10)" 2>&1 | grep -c 'permission denied')" "1"

legacy_case a "create table public.public_comment_rate_limits(token_hash text not null, sender_hash text not null, count int not null default 0, window_start timestamptz not null default now(), updated_at timestamptz not null default now(), primary key(token_hash,sender_hash))" "insert into public.public_comment_rate_limits(token_hash,sender_hash,count) values ('t','s',3),('t','x',1)" 2
legacy_case b "create table public.public_comment_rate_limits(token_hash text not null, sender_hash text not null, count int not null default 0, window_start timestamptz not null default now(), updated_at timestamptz not null default now())" "insert into public.public_comment_rate_limits(token_hash,sender_hash,count) values ('t','s',3),('t','x',1)" 2
legacy_case c "create table public.public_comment_rate_limits(token_hash text primary key, count int not null default 0)" "insert into public.public_comment_rate_limits(token_hash,count) values ('t',3)" 1

for d in fresh a b c; do q -d postgres -c "drop database if exists pgt_$d" >/dev/null; done
[ $FAIL = 0 ] && echo "ALL DB TESTS PASSED" || { echo "DB TESTS FAILED"; exit 1; }
