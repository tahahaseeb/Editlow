import assert from 'node:assert/strict';

// Linux/amd64 supabase/postgres:17.6.1.095 from CLI 2.84.2. This is the
// OCI image config digest, which Docker reports as the container's Image ID.
export const databaseImageId = 'sha256:972aabc75779f6e535f87e1669f36edbab02cdf8bf3f47d13579963c119adefb';

// PostgreSQL 17 pg_authid.dat, the image's init scripts, and the pinned CLI's
// internal/db/start/templates/webhook.sql bootstrap overlay.
// Role columns: name, LOGIN, SUPERUSER, BYPASSRLS, REPLICATION, CREATEDB,
// CREATEROLE, INHERIT. Only the reviewed Auth-enabled CLI profile is accepted.
const postgresRoles = [
  'pg_checkpoint', 'pg_create_subscription', 'pg_database_owner', 'pg_execute_server_program',
  'pg_maintain', 'pg_monitor', 'pg_read_all_data', 'pg_read_all_settings', 'pg_read_all_stats',
  'pg_read_server_files', 'pg_signal_backend', 'pg_stat_scan_tables', 'pg_use_reserved_connections',
  'pg_write_all_data', 'pg_write_server_files',
];

export const expectedRoleCatalog = {
  databaseOwner: 'postgres',
  roles: [
    ...postgresRoles.map(name => [name, false, false, false, false, false, false, true]),
    ['anon', false, false, false, false, false, false, true],
    ['authenticated', false, false, false, false, false, false, true],
    ['authenticator', true, false, false, false, false, false, false],
    ['dashboard_user', false, false, false, true, true, true, true],
    ['pgbouncer', true, false, false, false, false, false, true],
    ['postgres', true, false, true, true, true, true, true],
    ['service_role', false, false, true, false, false, false, true],
    ['supabase_admin', true, true, true, true, true, true, true],
    ['supabase_auth_admin', true, false, false, false, false, true, false],
    ['supabase_etl_admin', true, false, true, true, false, false, true],
    ['supabase_functions_admin', true, false, false, false, false, true, false],
    ['supabase_privileged_role', false, false, false, false, false, false, true],
    ['supabase_read_only_user', true, false, true, false, false, false, true],
    ['supabase_replication_admin', true, false, false, true, false, false, true],
    ['supabase_storage_admin', true, false, false, false, false, true, false],
  ],
  // Member, granted role, INHERIT OPTION, SET OPTION, ADMIN OPTION.
  // The implicit pg_database_owner edge is checked via databaseOwner above.
  memberships: [
    ['authenticator', 'anon', false, true, false],
    ['authenticator', 'authenticated', false, true, false],
    ['authenticator', 'service_role', false, true, false],
    ['pg_monitor', 'pg_read_all_settings', true, true, false],
    ['pg_monitor', 'pg_read_all_stats', true, true, false],
    ['pg_monitor', 'pg_stat_scan_tables', true, true, false],
    ['postgres', 'anon', true, true, true],
    ['postgres', 'authenticated', true, true, true],
    ['postgres', 'authenticator', true, true, true],
    ['postgres', 'pg_create_subscription', true, true, true],
    ['postgres', 'pg_monitor', true, true, true],
    ['postgres', 'pg_read_all_data', true, true, true],
    ['postgres', 'pg_signal_backend', true, true, true],
    ['postgres', 'service_role', true, true, true],
    ['postgres', 'supabase_functions_admin', true, true, false],
    ['postgres', 'supabase_privileged_role', true, true, false],
    ['supabase_etl_admin', 'pg_monitor', true, true, false],
    ['supabase_etl_admin', 'pg_read_all_data', true, true, false],
    ['supabase_etl_admin', 'supabase_privileged_role', true, true, false],
    ['supabase_read_only_user', 'pg_monitor', true, true, false],
    ['supabase_read_only_user', 'pg_read_all_data', true, true, false],
    ['supabase_storage_admin', 'authenticator', false, true, false],
  ],
};

export function verifyRoleCatalog(actual) {
  const sorted = rows => rows.map(row => JSON.stringify(row)).sort();
  assert.equal(actual.databaseOwner, expectedRoleCatalog.databaseOwner);
  assert.deepEqual(sorted(actual.roles), sorted(expectedRoleCatalog.roles), 'PostgreSQL role inventory or attributes changed');
  assert.deepEqual(sorted(actual.memberships), sorted(expectedRoleCatalog.memberships), 'PostgreSQL role memberships changed');
}
