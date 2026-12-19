import assert from 'node:assert/strict';

// Reviewed policy definitions from docs/cloud-phase-01-proposed.sql.
// Keep this reference independent of the migration loaded by the workflow.
const permanent = "(select auth.jwt() -> 'is_anonymous') = 'false'::jsonb";
const owner = 'owner_id = (select auth.uid())';
const profile = 'user_id = (select auth.uid())';
const sessionOwner = `${owner} and session_id = (select (auth.jwt() ->> 'session_id')::uuid)`;

const relations = [
  ['profiles', 'user_id uuid', 'profile', profile, 'create', profile, true],
  ['clients', 'owner_id uuid', 'client', owner, 'create', owner, true],
  ['videos', 'owner_id uuid', 'video', owner, 'create', owner, true],
  ['revision_notes', 'owner_id uuid', 'note', owner, 'append', owner, false],
  ['import_confirmations', 'owner_id uuid, session_id uuid', 'confirmation', owner, 'create', sessionOwner, false],
  ['import_receipts', 'owner_id uuid', 'receipt', owner, 'create', owner, false],
];

export function policyInventorySql() {
  // PostgreSQL parses and deparses both sets in the same session. This removes
  // formatting differences without rewriting operators, literals, or logic.
  const reference = relations.map(([table, columns, prefix, read, insertName, insert, update]) => {
    const target = `on pg_temp.${table}`;
    return [
      `create temporary table pg_temp.${table} (${columns});`,
      `create policy ${prefix}_permanent_account ${target} as restrictive for all to authenticated
        using (${permanent}) with check (${permanent});`,
      `create policy ${prefix}_read_own ${target} for select to authenticated using (${read});`,
      `create policy ${prefix}_${insertName}_own ${target} for insert to authenticated with check (${insert});`,
      update ? `create policy ${prefix}_update_own ${target} for update to authenticated using (${read}) with check (${insert});` : '',
    ].join('\n');
  }).join('\n');

  return `begin;
    set local search_path = pg_catalog;
    ${reference}
    with inventory as (
      select n.oid = pg_my_temp_schema() as is_reference, json_build_array(
        case when n.oid = pg_my_temp_schema() then 'editlow_private' else n.nspname::text end,
        c.relname, p.polname, p.polcmd, p.polpermissive, p.polroles,
        pg_get_expr(p.polqual, p.polrelid), pg_get_expr(p.polwithcheck, p.polrelid)) as definition
      from pg_policy p join pg_class c on p.polrelid = c.oid join pg_namespace n on c.relnamespace = n.oid
      where n.nspname in ('editlow_private', 'editlow_api') or n.oid = pg_my_temp_schema()
    )
    select json_build_object(
      'actual', json_agg(definition) filter (where not is_reference),
      'expected', json_agg(definition) filter (where is_reference)
    ) from inventory;
    rollback;`;
}

export function verifyPolicyInventory({ actual, expected }) {
  assert.equal(expected?.length, 21, 'Reviewed policy reference is incomplete');
  assert.ok(Array.isArray(actual), 'Editlow policy inventory is missing');
  const sorted = rows => rows.map(row => JSON.stringify(row)).sort();
  assert.deepEqual(sorted(actual), sorted(expected), 'Editlow policy definitions changed');
}
