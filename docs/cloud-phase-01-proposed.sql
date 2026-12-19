-- Review draft. Keep outside supabase/migrations until approved.
-- Target is a new Supabase project with auth.users, auth.uid(), and the
-- standard anon, authenticated, and service_role roles, on PostgreSQL 15+ (UTF-8).
-- Apply in disposable staging first and test via the actual Data API.
-- Exposing editlow_api in project settings is a separate, reviewed step.

begin;

create schema editlow_api;
create schema editlow_private;

revoke all on schema editlow_api, editlow_private from public, anon, authenticated, service_role;
-- Invoker routines and views need underlying privileges. The private schema
-- must remain outside every HTTP API schema/search-path allowlist.
grant usage on schema editlow_api, editlow_private to authenticated;

create table editlow_private.profiles (
  user_id uuid primary key default auth.uid()
    references auth.users (id) on delete cascade,
  display_name text check (
    display_name is null or (
      char_length(display_name) between 1 and 32 and display_name ~ '[^[:space:]]'
    )
  ),
  created_at timestamptz not null default statement_timestamp()
);

create table editlow_private.clients (
  owner_id uuid not null default auth.uid()
    references editlow_private.profiles (user_id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 200 and name ~ '[^[:space:]]'),
  row_version bigint not null default 1 check (row_version >= 1),
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp(),
  primary key (owner_id, id)
);

create table editlow_private.videos (
  owner_id uuid not null default auth.uid(),
  id uuid not null default gen_random_uuid(),
  client_id uuid not null,
  title text not null check (char_length(title) between 1 and 300 and title ~ '[^[:space:]]'),
  status text not null default 'Pending' check (status in ('Pending', 'Editing', 'Revision', 'Done')),
  deadline date check (deadline between date '0001-01-01' and date '9999-12-31'),
  row_version bigint not null default 1 check (row_version >= 1),
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp(),
  primary key (owner_id, id),
  foreign key (owner_id, client_id) references editlow_private.clients (owner_id, id) on delete cascade
);

create table editlow_private.revision_notes (
  owner_id uuid not null default auth.uid(),
  id uuid not null default gen_random_uuid(),
  video_id uuid not null,
  body text not null check (char_length(body) between 1 and 10000 and body ~ '[^[:space:]]'),
  -- Normal writes use the server default. A future importer may preserve
  -- legacy authored time. recorded_at records receipt by this database.
  authored_at timestamptz not null default statement_timestamp() check (
    authored_at >= timestamptz '0001-01-01 00:00:00+00'
    and authored_at < timestamptz '10000-01-01 00:00:00+00'
  ),
  recorded_at timestamptz not null default statement_timestamp(),
  primary key (owner_id, id),
  foreign key (owner_id, video_id) references editlow_private.videos (owner_id, id) on delete cascade
);

create table editlow_private.import_confirmations (
  owner_id uuid not null default auth.uid()
    references editlow_private.profiles (user_id) on delete cascade,
  request_id uuid not null,
  payload_sha256 bytea not null check (octet_length(payload_sha256) = 32),
  session_id uuid not null default ((auth.jwt() ->> 'session_id')::uuid),
  confirmed_at timestamptz not null default clock_timestamp(),
  primary key (owner_id, request_id),
  unique (owner_id, request_id, payload_sha256)
);

-- V1 allows exactly one completed bootstrap import per owner.
create table editlow_private.import_receipts (
  owner_id uuid primary key default auth.uid(),
  request_id uuid not null,
  payload_sha256 bytea not null,
  client_count integer not null check (client_count > 0),
  video_count integer not null check (video_count >= 0),
  note_count integer not null check (note_count >= 0),
  completed_at timestamptz not null default clock_timestamp(),
  foreign key (owner_id, request_id, payload_sha256)
    references editlow_private.import_confirmations (owner_id, request_id, payload_sha256) on delete cascade
);

create index videos_by_client on editlow_private.videos (owner_id, client_id);
create index open_videos_by_deadline on editlow_private.videos (owner_id, deadline, id)
  where deadline is not null and status <> 'Done';
create index notes_by_video_and_time on editlow_private.revision_notes (owner_id, video_id, authored_at desc, id);
create index notes_by_owner_and_time on editlow_private.revision_notes (owner_id, authored_at desc, id);
create index import_confirmations_by_owner_and_time on editlow_private.import_confirmations (owner_id, confirmed_at);

create function editlow_private.advance_row_version()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog
as $body$
begin
  new.row_version := old.row_version + 1;
  new.updated_at := statement_timestamp();
  return new;
end;
$body$;

create trigger clients_advance_row_version before update on editlow_private.clients
  for each row execute function editlow_private.advance_row_version();
create trigger videos_advance_row_version before update on editlow_private.videos
  for each row execute function editlow_private.advance_row_version();

alter table editlow_private.profiles enable row level security;
alter table editlow_private.clients enable row level security;
alter table editlow_private.videos enable row level security;
alter table editlow_private.revision_notes enable row level security;
alter table editlow_private.import_confirmations enable row level security;
alter table editlow_private.import_receipts enable row level security;

alter table editlow_private.profiles force row level security;
alter table editlow_private.clients force row level security;
alter table editlow_private.videos force row level security;
alter table editlow_private.revision_notes force row level security;
alter table editlow_private.import_confirmations force row level security;
alter table editlow_private.import_receipts force row level security;

-- Supabase Auth guest accounts also use the authenticated Postgres role.
-- Require a permanent-user claim even if anonymous sign-ins are later enabled.
create policy profile_permanent_account on editlow_private.profiles as restrictive for all to authenticated
  using ((select auth.jwt() -> 'is_anonymous') = 'false'::jsonb)
  with check ((select auth.jwt() -> 'is_anonymous') = 'false'::jsonb);
create policy client_permanent_account on editlow_private.clients as restrictive for all to authenticated
  using ((select auth.jwt() -> 'is_anonymous') = 'false'::jsonb)
  with check ((select auth.jwt() -> 'is_anonymous') = 'false'::jsonb);
create policy video_permanent_account on editlow_private.videos as restrictive for all to authenticated
  using ((select auth.jwt() -> 'is_anonymous') = 'false'::jsonb)
  with check ((select auth.jwt() -> 'is_anonymous') = 'false'::jsonb);
create policy note_permanent_account on editlow_private.revision_notes as restrictive for all to authenticated
  using ((select auth.jwt() -> 'is_anonymous') = 'false'::jsonb)
  with check ((select auth.jwt() -> 'is_anonymous') = 'false'::jsonb);
create policy confirmation_permanent_account on editlow_private.import_confirmations as restrictive for all to authenticated
  using ((select auth.jwt() -> 'is_anonymous') = 'false'::jsonb)
  with check ((select auth.jwt() -> 'is_anonymous') = 'false'::jsonb);
create policy receipt_permanent_account on editlow_private.import_receipts as restrictive for all to authenticated
  using ((select auth.jwt() -> 'is_anonymous') = 'false'::jsonb)
  with check ((select auth.jwt() -> 'is_anonymous') = 'false'::jsonb);

create policy profile_read_own on editlow_private.profiles for select to authenticated
  using (user_id = (select auth.uid()));
create policy profile_create_own on editlow_private.profiles for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy profile_update_own on editlow_private.profiles for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy client_read_own on editlow_private.clients for select to authenticated
  using (owner_id = (select auth.uid()));
create policy client_create_own on editlow_private.clients for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy client_update_own on editlow_private.clients for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

create policy video_read_own on editlow_private.videos for select to authenticated
  using (owner_id = (select auth.uid()));
create policy video_create_own on editlow_private.videos for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy video_update_own on editlow_private.videos for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

create policy note_read_own on editlow_private.revision_notes for select to authenticated
  using (owner_id = (select auth.uid()));
create policy note_append_own on editlow_private.revision_notes for insert to authenticated
  with check (owner_id = (select auth.uid()));

create policy confirmation_read_own on editlow_private.import_confirmations for select to authenticated
  using (owner_id = (select auth.uid()));
create policy confirmation_create_own on editlow_private.import_confirmations for insert to authenticated
  with check (
    owner_id = (select auth.uid()) and session_id = (select (auth.jwt() ->> 'session_id')::uuid)
  );
create policy receipt_read_own on editlow_private.import_receipts for select to authenticated
  using (owner_id = (select auth.uid()));
create policy receipt_create_own on editlow_private.import_receipts for insert to authenticated
  with check (owner_id = (select auth.uid()));

-- Security-invoker views run permissions and RLS checks as the caller.
-- Expose versions as decimal strings so JavaScript does not round bigint values.
create view editlow_api.profiles with (security_invoker = true) as
  select user_id, display_name, created_at from editlow_private.profiles;

create view editlow_api.clients with (security_invoker = true) as
  select id, name, row_version::text as row_version, created_at, updated_at from editlow_private.clients;

create view editlow_api.videos with (security_invoker = true) as
  select id, client_id, title, status, deadline, row_version::text as row_version, created_at, updated_at
  from editlow_private.videos;

create view editlow_api.revision_notes with (security_invoker = true) as
  select id, video_id, body, authored_at, recorded_at from editlow_private.revision_notes;

-- Keep bootstrap retryable without allowing it to overwrite an existing profile.
create function editlow_api.ensure_profile()
returns uuid
language plpgsql
security invoker
set search_path = pg_catalog
as $body$
declare
  actor uuid := auth.uid();
begin
  if actor is null or auth.jwt() -> 'is_anonymous' is distinct from 'false'::jsonb then
    raise exception 'Permanent account required' using errcode = '42501';
  end if;
  insert into editlow_private.profiles (display_name) values (null)
    on conflict (user_id) do nothing;
  return actor;
end;
$body$;

-- Serialize this owner's mutations. The future empty-workspace importer
-- must acquire this same lock before it checks for any existing client rows.
create function editlow_private.lock_own_workspace()
returns uuid
language plpgsql
security invoker
set search_path = pg_catalog
as $body$
declare
  actor uuid := auth.uid();
begin
  if actor is null or auth.jwt() -> 'is_anonymous' is distinct from 'false'::jsonb then
    raise exception 'Permanent account required' using errcode = '42501';
  end if;
  perform 1 from editlow_private.profiles as profile
    where profile.user_id = actor
    for update;
  if not found then
    raise exception 'Workspace is unavailable' using errcode = '42501';
  end if;
  return actor;
end;
$body$;

create function editlow_api.set_display_name(p_display_name text)
returns void
language plpgsql
security invoker
set search_path = pg_catalog
as $body$
declare
  actor uuid := editlow_private.lock_own_workspace();
begin
  update editlow_private.profiles set display_name = p_display_name where user_id = actor;
end;
$body$;

create function editlow_api.create_client(p_name text)
returns uuid
language plpgsql
security invoker
set search_path = pg_catalog
as $body$
declare
  new_id uuid;
begin
  perform editlow_private.lock_own_workspace();
  insert into editlow_private.clients (name) values (p_name) returning id into new_id;
  return new_id;
end;
$body$;

create function editlow_api.rename_client(p_id uuid, p_expected_version bigint, p_name text)
returns text
language plpgsql
security invoker
set search_path = pg_catalog
as $body$
declare
  actor uuid := editlow_private.lock_own_workspace();
  next_version text;
begin
  update editlow_private.clients
    set name = p_name
    where owner_id = actor and id = p_id and row_version = p_expected_version
    returning row_version::text into next_version;
  return next_version;
end;
$body$;

create function editlow_api.create_video(p_client_id uuid, p_title text, p_deadline date)
returns uuid
language plpgsql
security invoker
set search_path = pg_catalog
as $body$
declare
  new_id uuid;
begin
  perform editlow_private.lock_own_workspace();
  insert into editlow_private.videos (client_id, title, deadline)
    values (p_client_id, p_title, p_deadline) returning id into new_id;
  return new_id;
end;
$body$;

create function editlow_api.edit_video(
  p_id uuid, p_expected_version bigint, p_title text, p_status text, p_deadline date
)
returns text
language plpgsql
security invoker
set search_path = pg_catalog
as $body$
declare
  actor uuid := editlow_private.lock_own_workspace();
  next_version text;
begin
  update editlow_private.videos
    set title = p_title, status = p_status, deadline = p_deadline
    where owner_id = actor and id = p_id and row_version = p_expected_version
    returning row_version::text into next_version;
  return next_version;
end;
$body$;

create function editlow_api.append_revision_note(p_video_id uuid, p_body text)
returns uuid
language plpgsql
security invoker
set search_path = pg_catalog
as $body$
declare
  new_id uuid;
begin
  perform editlow_private.lock_own_workspace();
  insert into editlow_private.revision_notes (video_id, body)
    values (p_video_id, p_body) returning id into new_id;
  return new_id;
end;
$body$;

create function editlow_private.import_payload_digest(payload text)
returns bytea
language plpgsql
immutable
security invoker
set search_path = pg_catalog
as $body$
begin
  if payload is null or octet_length(payload) not between 1 and 2097152 then
    raise exception 'Import exceeds the supported payload bounds' using errcode = '22023';
  end if;
  return sha256(convert_to(payload, 'UTF8'));
end;
$body$;

-- Inspect JSON before conversion to JSONB, which discards duplicate keys.
create function editlow_private.require_import_keys(value json, expected text[])
returns void
language plpgsql
immutable
security invoker
set search_path = pg_catalog
as $body$
begin
  if json_typeof(value) is distinct from 'object' then
    raise exception 'Import record must be an object' using errcode = '22023';
  end if;
  if not (select count(*) = cardinality(expected)
      and count(distinct key collate "C") = cardinality(expected)
      and coalesce(bool_and(key collate "C" = any(expected)), false)
      from json_object_keys(value) as keys(key)) then
    raise exception 'Import record has missing, duplicate, or unexpected fields' using errcode = '22023';
  end if;
end;
$body$;

create function editlow_private.require_import_text(value json, max_chars integer)
returns text
language plpgsql
immutable
security invoker
set search_path = pg_catalog
as $body$
declare
  content text;
  -- The ECMAScript trim whitespace set used by the local validator.
  trim_chars constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
begin
  if json_typeof(value) is distinct from 'string' then
    raise exception 'Import field must be text' using errcode = '22023';
  end if;
  content := value #>> '{}';
  if char_length(content) not between 1 and max_chars or content collate "C" <> btrim(content, trim_chars) then
    raise exception 'Import text is empty, untrimmed, or too long' using errcode = '22023';
  end if;
  return content;
end;
$body$;

create function editlow_private.validate_import_v1(payload text)
returns jsonb
language plpgsql
stable
security invoker
set search_path = pg_catalog
as $body$
declare
  snapshot json;
  document jsonb;
  item json;
  note json;
  value text;
  total_notes integer := 0;
begin
  if payload is null or octet_length(payload) not between 1 and 2097152 then
    raise exception 'Import exceeds the supported payload bounds' using errcode = '22023';
  end if;
  snapshot := payload::json;
  perform editlow_private.require_import_keys(snapshot, array['clients', 'schemaVersion', 'videos']);
  if json_typeof(snapshot -> 'schemaVersion') is distinct from 'number'
      or (snapshot ->> 'schemaVersion')::numeric <> 1 then
    raise exception 'Unsupported import schema version' using errcode = '22023';
  end if;
  if json_typeof(snapshot -> 'clients') is distinct from 'array'
      or json_typeof(snapshot -> 'videos') is distinct from 'array' then
    raise exception 'Import clients and videos must be arrays' using errcode = '22023';
  end if;
  if json_array_length(snapshot -> 'clients') not between 1 and 1000
      or json_array_length(snapshot -> 'videos') > 5000 then
    raise exception 'Import contains an unsupported number of clients or videos' using errcode = '22023';
  end if;

  for item in select entry from json_array_elements(snapshot -> 'clients') as clients(entry) loop
    perform editlow_private.require_import_keys(item, array['id', 'name']);
    if octet_length(editlow_private.require_import_text(item -> 'id', 256)) > 256 then
      raise exception 'Legacy ID exceeds 256 bytes' using errcode = '22023';
    end if;
    perform editlow_private.require_import_text(item -> 'name', 200);
  end loop;

  for item in select entry from json_array_elements(snapshot -> 'videos') as videos(entry) loop
    perform editlow_private.require_import_keys(item, array['clientId', 'deadline', 'id', 'revisionNotes', 'status', 'title']);
    if octet_length(editlow_private.require_import_text(item -> 'id', 256)) > 256
        or octet_length(editlow_private.require_import_text(item -> 'clientId', 256)) > 256 then
      raise exception 'Legacy ID exceeds 256 bytes' using errcode = '22023';
    end if;
    perform editlow_private.require_import_text(item -> 'title', 300);
    if editlow_private.require_import_text(item -> 'status', 8) not in ('Pending', 'Editing', 'Revision', 'Done') then
      raise exception 'Invalid video status' using errcode = '22023';
    end if;
    if json_typeof(item -> 'deadline') <> 'null' then
      value := editlow_private.require_import_text(item -> 'deadline', 10);
      if value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or left(value, 4) = '0000' then
        raise exception 'Invalid deadline' using errcode = '22023';
      end if;
      perform value::date;
    end if;
    if json_typeof(item -> 'revisionNotes') is distinct from 'array' then
      raise exception 'Revision notes must be an array' using errcode = '22023';
    end if;
    total_notes := total_notes + json_array_length(item -> 'revisionNotes');
    if total_notes > 10000 then
      raise exception 'Import contains too many revision notes' using errcode = '22023';
    end if;
    for note in select entry from json_array_elements(item -> 'revisionNotes') as notes(entry) loop
      perform editlow_private.require_import_keys(note, array['createdAt', 'id', 'text']);
      if octet_length(editlow_private.require_import_text(note -> 'id', 256)) > 256 then
        raise exception 'Legacy ID exceeds 256 bytes' using errcode = '22023';
      end if;
      perform editlow_private.require_import_text(note -> 'text', 10000);
      value := editlow_private.require_import_text(note -> 'createdAt', 24);
      if value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]{1,3})?Z$'
          or left(value, 4) = '0000' then
        raise exception 'Invalid note timestamp' using errcode = '22023';
      end if;
      perform value::timestamptz;
    end loop;
  end loop;

  document := snapshot::jsonb;
  if exists (select 1 from jsonb_array_elements(document -> 'clients') as c(entry)
      group by (entry ->> 'id') collate "C" having count(*) > 1)
      or exists (select 1 from jsonb_array_elements(document -> 'videos') as v(entry)
      group by (entry ->> 'id') collate "C" having count(*) > 1)
      or exists (select 1 from jsonb_array_elements(document -> 'videos') as v(entry)
      cross join lateral jsonb_array_elements(v.entry -> 'revisionNotes') as n(entry)
      group by (n.entry ->> 'id') collate "C" having count(*) > 1) then
    raise exception 'Duplicate legacy record ID' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(document -> 'videos') as v(entry)
      where not exists (select 1 from jsonb_array_elements(document -> 'clients') as c(entry)
        where (c.entry ->> 'id') collate "C" = (v.entry ->> 'clientId') collate "C")) then
    raise exception 'Missing legacy parent client' using errcode = '22023';
  end if;
  return document;
exception
  -- PostgreSQL cast errors can embed raw user content. Return a safe error.
  when data_exception then
    raise exception 'Invalid or unsupported import snapshot' using errcode = '22023';
end;
$body$;

create function editlow_private.lock_import_session()
returns uuid
language plpgsql
security invoker
set search_path = pg_catalog
as $body$
declare
  active_session uuid := (auth.jwt() ->> 'session_id')::uuid;
begin
  if active_session is null then
    raise exception 'Auth session required for import' using errcode = '42501';
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Import requires read committed isolation' using errcode = '25000';
  end if;
  perform editlow_private.lock_own_workspace();
  return active_session;
end;
$body$;

-- Caller holds the workspace lock before checking or writing receipts.
create function editlow_private.check_import_replay(p_request_id uuid, digest bytea)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $body$
declare
  actor uuid := auth.uid();
  receipt editlow_private.import_receipts%rowtype;
begin
  if p_request_id is null then
    raise exception 'Import request ID is required' using errcode = '22023';
  end if;
  if exists (select 1 from editlow_private.import_confirmations as c
      where c.owner_id = actor and c.request_id = p_request_id and c.payload_sha256 <> digest) then
    raise exception 'Import request already bound to a different file' using errcode = 'PT409';
  end if;
  select * into receipt from editlow_private.import_receipts where owner_id = actor;
  if not found then
    return null;
  end if;
  if receipt.payload_sha256 <> digest then
    raise exception 'Workspace has a completed import for a different file' using errcode = 'PT409';
  end if;
  return jsonb_build_object('status', 'already_imported', 'request_id', receipt.request_id,
    'clients', receipt.client_count, 'videos', receipt.video_count, 'notes', receipt.note_count,
    'completed_at', receipt.completed_at);
end;
$body$;

create function editlow_api.confirm_workspace_import_v1(
  p_request_id uuid, p_reviewed_user_id uuid, p_reviewed_sha256 text, p_confirmed boolean, p_payload text
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $body$
declare
  actor uuid := auth.uid();
  digest bytea;
  active_session uuid;
  confirmation editlow_private.import_confirmations%rowtype;
  replay jsonb;
begin
  if actor is null or p_confirmed is distinct from true or p_reviewed_user_id is distinct from actor then
    raise exception 'Explicit confirmation by the reviewed account is required' using errcode = '42501';
  end if;
  digest := editlow_private.import_payload_digest(p_payload);
  if p_reviewed_sha256 is distinct from encode(digest, 'hex') then
    raise exception 'The file no longer matches the preview' using errcode = '22023';
  end if;
  active_session := editlow_private.lock_import_session();
  replay := editlow_private.check_import_replay(p_request_id, digest);
  if replay is not null then
    return replay;
  end if;
  if exists (select 1 from editlow_private.clients where owner_id = actor) then
    raise exception 'Import requires an empty workspace' using errcode = 'PT409';
  end if;

  select * into confirmation from editlow_private.import_confirmations as c
    where c.owner_id = actor and c.request_id = p_request_id;
  if found then
    if confirmation.session_id <> active_session
        or confirmation.confirmed_at + interval '15 minutes' <= clock_timestamp() then
      raise exception 'Import requires a fresh confirmation and request ID' using errcode = '42501';
    end if;
  else
    if (select count(*) from editlow_private.import_confirmations as c
        where c.owner_id = actor and c.confirmed_at > clock_timestamp() - interval '24 hours') >= 12 then
      raise exception 'Too many import confirmations' using errcode = 'PT429';
    end if;
    perform editlow_private.validate_import_v1(p_payload);
    insert into editlow_private.import_confirmations (request_id, payload_sha256)
      values (p_request_id, digest) returning * into confirmation;
  end if;
  return jsonb_build_object('status', 'confirmed', 'request_id', confirmation.request_id,
    'expires_at', confirmation.confirmed_at + interval '15 minutes');
end;
$body$;

create function editlow_api.import_workspace_v1(p_request_id uuid, p_payload text)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $body$
declare
  actor uuid := auth.uid();
  digest bytea := editlow_private.import_payload_digest(p_payload);
  active_session uuid := editlow_private.lock_import_session();
  confirmation editlow_private.import_confirmations%rowtype;
  replay jsonb;
  document jsonb;
  client_ids jsonb;
  video_ids jsonb;
  clients_written integer;
  videos_written integer;
  notes_written integer;
  receipt editlow_private.import_receipts%rowtype;
begin
  replay := editlow_private.check_import_replay(p_request_id, digest);
  if replay is not null then
    return replay;
  end if;
  select * into confirmation from editlow_private.import_confirmations as c
    where c.owner_id = actor and c.request_id = p_request_id and c.payload_sha256 = digest
      and c.session_id = active_session;
  if not found or confirmation.confirmed_at + interval '15 minutes' <= clock_timestamp() then
    raise exception 'Valid import confirmation required' using errcode = '42501';
  end if;
  if exists (select 1 from editlow_private.clients where owner_id = actor) then
    raise exception 'Import requires an empty workspace' using errcode = 'PT409';
  end if;
  document := editlow_private.validate_import_v1(p_payload);

  -- Source ID maps are transaction-local values. No legacy IDs are persisted.
  select jsonb_object_agg(c.entry ->> 'id', gen_random_uuid()) into client_ids
    from jsonb_array_elements(document -> 'clients') as c(entry);
  select jsonb_object_agg(v.entry ->> 'id', gen_random_uuid()) into video_ids
    from jsonb_array_elements(document -> 'videos') as v(entry);

  insert into editlow_private.clients (id, name)
    select (client_ids ->> (c.entry ->> 'id'))::uuid, c.entry ->> 'name'
    from jsonb_array_elements(document -> 'clients') as c(entry);
  get diagnostics clients_written = row_count;

  insert into editlow_private.videos (id, client_id, title, status, deadline)
    select (video_ids ->> (v.entry ->> 'id'))::uuid, (client_ids ->> (v.entry ->> 'clientId'))::uuid,
      v.entry ->> 'title', v.entry ->> 'status', (v.entry ->> 'deadline')::date
    from jsonb_array_elements(document -> 'videos') as v(entry);
  get diagnostics videos_written = row_count;

  insert into editlow_private.revision_notes (video_id, body, authored_at)
    select (video_ids ->> (v.entry ->> 'id'))::uuid, n.entry ->> 'text', (n.entry ->> 'createdAt')::timestamptz
    from jsonb_array_elements(document -> 'videos') as v(entry)
    cross join lateral jsonb_array_elements(v.entry -> 'revisionNotes') as n(entry);
  get diagnostics notes_written = row_count;

  if clients_written <> jsonb_array_length(document -> 'clients')
      or videos_written <> jsonb_array_length(document -> 'videos')
      or notes_written <> (select coalesce(sum(jsonb_array_length(v.entry -> 'revisionNotes')), 0)
        from jsonb_array_elements(document -> 'videos') as v(entry)) then
    raise exception 'Import row count verification failed' using errcode = '23514';
  end if;

  insert into editlow_private.import_receipts (request_id, payload_sha256, client_count, video_count, note_count)
    values (p_request_id, digest, clients_written, videos_written, notes_written) returning * into receipt;
  return jsonb_build_object('status', 'imported', 'request_id', receipt.request_id,
    'clients', receipt.client_count, 'videos', receipt.video_count, 'notes', receipt.note_count,
    'completed_at', receipt.completed_at);
end;
$body$;

revoke all on all tables in schema editlow_api, editlow_private from public, anon, authenticated, service_role;
revoke all on all functions in schema editlow_api, editlow_private from public, anon, authenticated, service_role;

grant select on editlow_api.profiles, editlow_api.clients, editlow_api.videos, editlow_api.revision_notes
  to authenticated;
grant select on editlow_private.profiles, editlow_private.clients, editlow_private.videos, editlow_private.revision_notes
  to authenticated;
grant select on editlow_private.import_confirmations, editlow_private.import_receipts to authenticated;

grant insert (display_name), update (display_name) on editlow_private.profiles to authenticated;
-- Import uses server-generated IDs, the archived status, and authored time.
-- Ordinary RPC signatures do not allow callers to supply these columns.
grant insert (id, name), update (name) on editlow_private.clients to authenticated;
grant insert (id, client_id, title, status, deadline), update (title, status, deadline)
  on editlow_private.videos to authenticated;
grant insert (video_id, body, authored_at) on editlow_private.revision_notes to authenticated;
grant insert (request_id, payload_sha256) on editlow_private.import_confirmations to authenticated;
grant insert (request_id, payload_sha256, client_count, video_count, note_count)
  on editlow_private.import_receipts to authenticated;

grant execute on function editlow_private.lock_own_workspace() to authenticated;
grant execute on function editlow_private.import_payload_digest(text) to authenticated;
grant execute on function editlow_private.require_import_keys(json, text[]) to authenticated;
grant execute on function editlow_private.require_import_text(json, integer) to authenticated;
grant execute on function editlow_private.validate_import_v1(text) to authenticated;
grant execute on function editlow_private.lock_import_session() to authenticated;
grant execute on function editlow_private.check_import_replay(uuid, bytea) to authenticated;
grant execute on function editlow_api.ensure_profile() to authenticated;
grant execute on function editlow_api.set_display_name(text) to authenticated;
grant execute on function editlow_api.create_client(text) to authenticated;
grant execute on function editlow_api.rename_client(uuid, bigint, text) to authenticated;
grant execute on function editlow_api.create_video(uuid, text, date) to authenticated;
grant execute on function editlow_api.edit_video(uuid, bigint, text, text, date) to authenticated;
grant execute on function editlow_api.append_revision_note(uuid, text) to authenticated;
grant execute on function editlow_api.confirm_workspace_import_v1(uuid, uuid, text, boolean, text) to authenticated;
grant execute on function editlow_api.import_workspace_v1(uuid, text) to authenticated;

-- No ordinary DELETE, reparenting, note edits, or administrative grants.
-- Import confirmations and receipts deliberately have no public read views.

commit;
