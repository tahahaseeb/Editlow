-- Load only into a new disposable stack after the Editlow migration.
-- This file is not an application migration.
do $checks$
declare
  actual text[];
  item record;
  privilege text;
  role_name text;
  column_name text;
  migration_owner oid := current_user::regrole;
  authenticated_role oid := 'authenticated'::regrole;
  puts jsonb := '{"profiles":["display_name"],"clients":["id","name"],"videos":["id","client_id","title","status","deadline"],"revision_notes":["video_id","body","authored_at"],"import_confirmations":["request_id","payload_sha256"],"import_receipts":["request_id","payload_sha256","client_count","video_count","note_count"]}';
  edits jsonb := '{"profiles":["display_name"],"clients":["name"],"videos":["title","status","deadline"]}';
  api_routines text[] := array[
    'editlow_api.append_revision_note(uuid,text)', 'editlow_api.confirm_workspace_import_v1(uuid,uuid,text,boolean,text)',
    'editlow_api.create_client(text)', 'editlow_api.create_video(uuid,text,date)',
    'editlow_api.edit_video(uuid,bigint,text,text,date)', 'editlow_api.ensure_profile()',
    'editlow_api.import_workspace_v1(uuid,text)', 'editlow_api.rename_client(uuid,bigint,text)',
    'editlow_api.set_display_name(text)'
  ];
  private_routines text[] := array[
    'editlow_private.check_import_replay(uuid,bytea)', 'editlow_private.import_payload_digest(text)',
    'editlow_private.lock_import_session()', 'editlow_private.lock_own_workspace()',
    'editlow_private.require_import_keys(json,text[])', 'editlow_private.require_import_text(json,integer)',
    'editlow_private.validate_import_v1(text)'
  ];
begin
  if current_setting('server_version_num')::integer < 150000 or current_setting('server_encoding') <> 'UTF8' then
    raise exception 'Unexpected disposable database version or encoding';
  end if;
  if (select array_agg(version order by version) from supabase_migrations.schema_migrations)
      is distinct from array['20260101000000']::text[] then
    raise exception 'Expected exactly the first Editlow migration';
  end if;
  if exists (select 1 from pg_roles where rolname in ('authenticator', 'anon', 'authenticated')
      and (rolsuper or rolbypassrls)) then
    raise exception 'Unexpected bypass for an API role';
  end if;

  -- Check direct grants separately from effective access. Ignore only the
  -- verified migration owner's inherent privileges.
  if exists (
    select 1 from pg_namespace n
    cross join lateral aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) acl
    where n.nspname in ('editlow_api', 'editlow_private') and acl.grantee <> n.nspowner
      and (acl.grantee <> authenticated_role or acl.grantor <> migration_owner
        or acl.privilege_type <> 'USAGE' or acl.is_grantable)
  ) or exists (
    select 1 from pg_namespace where nspname in ('editlow_api', 'editlow_private') and nspowner <> migration_owner
  ) then
    raise exception 'Unexpected Editlow schema owner or direct grant';
  end if;

  foreach role_name in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
    foreach privilege in array array['editlow_api', 'editlow_private'] loop
      if has_schema_privilege(role_name, privilege, 'CREATE')
          or has_schema_privilege(role_name, privilege, 'USAGE') <> (role_name = 'authenticated') then
        raise exception 'Unexpected effective Editlow schema privileges';
      end if;
    end loop;
  end loop;

  select array_agg(relname::text order by relname) into actual
    from pg_class where relnamespace = 'editlow_private'::regnamespace and relkind in ('r', 'p', 'v', 'm', 'f', 'S');
  if actual is distinct from array['clients','import_confirmations','import_receipts','profiles','revision_notes','videos'] then
    raise exception 'Unexpected private relation inventory';
  end if;
  select array_agg(relname::text order by relname) into actual
    from pg_class where relnamespace = 'editlow_api'::regnamespace and relkind in ('r', 'p', 'v', 'm', 'f', 'S');
  if actual is distinct from array['clients','profiles','revision_notes','videos'] then
    raise exception 'Unexpected API relation inventory';
  end if;
  if exists (select 1 from pg_publication_tables where schemaname in ('editlow_private', 'editlow_api')) then
    raise exception 'Editlow relation in a Realtime publication';
  end if;

  for item in select c.oid, n.nspname as schema_name, c.relname, c.relkind, c.relrowsecurity,
      c.relforcerowsecurity, c.reloptions, c.relowner, c.relacl from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname in ('editlow_api', 'editlow_private') and c.relkind in ('r', 'v') loop
    if item.schema_name = 'editlow_private' and (item.relkind <> 'r' or not item.relrowsecurity or not item.relforcerowsecurity) then
      raise exception 'RLS or forced RLS missing from private table';
    end if;
    if item.schema_name = 'editlow_api' and (item.relkind <> 'v' or not coalesce('security_invoker=true' = any(item.reloptions), false)) then
      raise exception 'API relation is not an invoker view';
    end if;
    if item.relowner <> migration_owner or exists (
      select 1 from aclexplode(coalesce(item.relacl, acldefault('r', item.relowner))) acl
      where acl.grantee <> item.relowner
        and (acl.grantee <> authenticated_role or acl.grantor <> migration_owner
          or acl.privilege_type <> 'SELECT' or acl.is_grantable)
    ) then
      raise exception 'Unexpected relation owner or direct grant on %', item.relname;
    end if;
    if exists (
      select 1 from pg_attribute a cross join lateral aclexplode(a.attacl) acl
      where a.attrelid = item.oid and not a.attisdropped
        and acl.grantee <> item.relowner
        and (acl.grantee <> authenticated_role or acl.grantor <> migration_owner or acl.is_grantable
          or item.schema_name <> 'editlow_private' or not (
            (acl.privilege_type = 'INSERT' and coalesce((puts -> item.relname::text) ? a.attname::text, false)) or
            (acl.privilege_type = 'UPDATE' and coalesce((edits -> item.relname::text) ? a.attname::text, false))
          ))
    ) then
      raise exception 'Unexpected direct column grant on %', item.relname;
    end if;
    foreach role_name in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
      foreach privilege in array array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] loop
        if has_table_privilege(role_name, item.oid, privilege) <> (role_name = 'authenticated' and privilege = 'SELECT') then
          raise exception 'Unexpected table privilege on % for %', item.relname, role_name;
        end if;
      end loop;
      for column_name in select attname::text from pg_attribute where attrelid = item.oid and not attisdropped loop
        foreach privilege in array array['SELECT','INSERT','UPDATE','REFERENCES'] loop
          if has_column_privilege(role_name, item.oid, column_name, privilege) <> (
              role_name = 'authenticated' and (privilege = 'SELECT' or (
                item.schema_name = 'editlow_private' and (
                  (privilege = 'INSERT' and coalesce((puts -> item.relname::text) ? column_name, false)) or
                  (privilege = 'UPDATE' and coalesce((edits -> item.relname::text) ? column_name, false))
                )
              ))
          ) then
            raise exception 'Unexpected column privilege on %.% for %', item.relname, column_name, role_name;
          end if;
        end loop;
      end loop;
    end loop;
  end loop;

  select array_agg(p.oid::regprocedure::text order by p.oid::regprocedure::text) into actual
    from pg_proc p where p.pronamespace = 'editlow_api'::regnamespace;
  if actual is distinct from api_routines then
    raise exception 'Unexpected callable API inventory';
  end if;
  foreach privilege in array api_routines || private_routines loop
    if to_regprocedure(privilege) is null then raise exception 'Missing declared RPC or helper'; end if;
  end loop;
  for item in select p.oid, p.prosecdef, p.proconfig, p.proowner, p.proacl from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('editlow_api', 'editlow_private') loop
    if item.prosecdef or not coalesce('search_path=pg_catalog' = any(item.proconfig), false) then
      raise exception 'Unexpected RPC execution context';
    end if;
    if item.proowner <> migration_owner or exists (
      select 1 from aclexplode(coalesce(item.proacl, acldefault('f', item.proowner))) acl
      where acl.grantee <> item.proowner
        and (acl.grantee <> authenticated_role or acl.grantor <> migration_owner or acl.is_grantable
          or acl.privilege_type <> 'EXECUTE' or not (item.oid::regprocedure::text = any(api_routines || private_routines)))
    ) then
      raise exception 'Unexpected routine owner or direct EXECUTE grant on %', item.oid::regprocedure;
    end if;
    foreach role_name in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
      if has_function_privilege(role_name, item.oid, 'EXECUTE') <> (
          role_name = 'authenticated' and item.oid::regprocedure::text = any(api_routines || private_routines)
      ) then
        raise exception 'Unexpected effective RPC or helper EXECUTE grant';
      end if;
    end loop;
  end loop;
end;
$checks$;

begin;

create function editlow_private.ci_wait_on_import_client() returns trigger
language plpgsql security invoker set search_path = pg_catalog as $$
begin
  if new.name = 'Editlow CI import lock barrier' then
    perform pg_advisory_xact_lock(319180, 1);
  end if;
  return new;
end;
$$;

create function editlow_private.ci_abort_note() returns trigger
language plpgsql security invoker set search_path = pg_catalog as $$
begin
  if new.body = 'Editlow staging fail after parents' then
    raise exception 'Disposable note failure' using errcode = '23514';
  end if;
  return new;
end;
$$;

create function editlow_private.ci_abort_after_receipt() returns trigger
language plpgsql security invoker set search_path = pg_catalog as $$
begin
  if new.request_id = '51ed2d9a-dd69-4df0-b9ff-26fd2af588d1'::uuid then
    raise exception 'Disposable failure after receipt insertion' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function editlow_private.ci_wait_on_import_client(), editlow_private.ci_abort_note(),
  editlow_private.ci_abort_after_receipt() from public, anon, authenticated, service_role;

create trigger ci_wait_on_import_client before insert on editlow_private.clients
  for each row execute function editlow_private.ci_wait_on_import_client();
create trigger ci_abort_note before insert on editlow_private.revision_notes
  for each row execute function editlow_private.ci_abort_note();
create trigger ci_abort_after_receipt after insert on editlow_private.import_receipts
  for each row execute function editlow_private.ci_abort_after_receipt();

commit;
