#!/usr/bin/env bun
/**
 * Restores an object of the `objects` bucket to an earlier version (OPS-06 step 8; docs/cloud/backups.md): for an
 * object overwritten or deleted by mistake, never for one a person or OPS-07 deleted on request.
 *
 *   bun infra/dr/restore-object.ts --env <env> --bucket objects --key orgs/<orgId>/<class>/<objectId> --version <id>
 *     [--database <url>]
 *
 * Before anything is copied, PLT-17's `objects` row of the object is read (`--database`, default the local stack's
 * DATABASE_URL): a row that is gone or `deleting` means "deleted on request; not restored" (exit 1), and so does a
 * database without the `objects` table (older than PLT-17's migration 0016), where nothing tells a mistake from a
 * deletion. A row in another state than `ready` is refused too. Then the version is copied over the current object (S3
 * `CopyObject` with `versionId`), so the bucket keeps every version it had.
 *
 * `--env local` uses the local S3 server's versioning (providers/local.ts); `--bucket objects` is the stack's
 * OBJECT_STORAGE_BUCKET. Staging and production use the D2 provider's adapter (OPS-06 M2).
 *
 * Exit 0 when restored, 1 when refused or failed, 2 on wrong usage. URLs are printed without credentials.
 */
import { SQL } from 'bun'
import { readOptions, reportError } from './cli.ts'
import { readLocalStackEnv } from './env-file.ts'
import { DrError, ENVIRONMENTS, safeUrl, scrubUrls, type DrEnvironment, type DrProvider } from './provider.ts'
import { providerFor } from './restore-db.ts'

const USAGE = 'usage: bun infra/dr/restore-object.ts --env <local|staging|production> --bucket objects --key orgs/<orgId>/<class>/<objectId> --version <id> [--database <url>]'

/** PLT-17's key layout: `orgs/<orgId>/<class>/<objectId>`. */
const OBJECT_KEY = /^orgs\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/([a-z][a-z0-9_-]{0,62})\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/

export interface ObjectArgs {
  env: DrEnvironment
  bucket: string
  key: string
  orgId: string
  objectId: string
  version: string
  database?: string
}

export function parseObjectArgs(argv: string[]): ObjectArgs {
  const o = readOptions(argv, { values: ['--env', '--bucket', '--key', '--version', '--database'] })
  const env = o['--env']
  if (!env || !(ENVIRONMENTS as readonly string[]).includes(env)) throw new DrError(`--env must be one of ${ENVIRONMENTS.join(', ')}`, 2)
  for (const name of ['--bucket', '--key', '--version'] as const) if (!o[name]) throw new DrError(`${name} is required`, 2)
  const m = OBJECT_KEY.exec(o['--key']!)
  if (!m) throw new DrError(`--key must be orgs/<orgId>/<class>/<objectId> (PLT-17's layout; got ${JSON.stringify(o['--key']!.slice(0, 80))})`, 2)
  if (!/^[A-Za-z0-9._+=-]{1,1024}$/.test(o['--version']!)) throw new DrError('--version is not an object version id', 2)
  if (o['--database'] && !/^postgres(ql)?:\/\//.test(o['--database'])) throw new DrError(`${safeUrl(o['--database'])} is not a postgres:// URL`, 2)
  return { env: env as DrEnvironment, bucket: o['--bucket']!, key: o['--key']!, orgId: m[1]!, objectId: m[3]!, version: o['--version']!, database: o['--database'] }
}

/** The state of the object's `objects` row: `no-table` without PLT-17's table, `gone` without the row. */
export async function objectState(databaseUrl: string, orgId: string, objectId: string): Promise<string> {
  const sql = new SQL(databaseUrl, { max: 1, connectionTimeout: 10 })
  try {
    const table = (await sql`select to_regclass('public.objects') as t`)[0]?.t
    if (!table) return 'no-table'
    const rows = (await sql`select state from objects where id = ${objectId} and org_id = ${orgId}`) as Array<{ state: string }>
    return rows[0]?.state ?? 'gone'
  } catch (err) {
    throw new DrError(`cannot read the objects row at ${safeUrl(databaseUrl)}: ${scrubUrls(err instanceof Error ? err.message : String(err))}`)
  } finally {
    await sql.close().catch(() => {})
  }
}

/** Why a restore of an object in `state` is refused; undefined when it may go ahead. */
export function refusal(state: string): string | undefined {
  if (state === 'ready') return undefined
  if (state === 'gone' || state === 'deleting') return 'deleted on request; not restored'
  if (state === 'no-table') return 'deleted on request; not restored (the platform database has no objects table yet (PLT-17), so a deletion on request cannot be ruled out)'
  return `the object is ${state}, not ready; not restored`
}

export interface ObjectDeps {
  provider(env: DrEnvironment): DrProvider
  /** The stack's settings: DATABASE_URL and OBJECT_STORAGE_BUCKET for `--env local`. */
  localEnv(): Record<string, string>
  objectState(databaseUrl: string, orgId: string, objectId: string): Promise<string>
  print(line: string): void
}

export async function main(argv: string[], deps: ObjectDeps = { provider: providerFor, localEnv: () => readLocalStackEnv(), objectState, print: (l) => console.log(l) }): Promise<number> {
  try {
    const args = parseObjectArgs(argv)
    const provider = deps.provider(args.env)
    const local = args.env === 'local' ? deps.localEnv() : {}
    const database = args.database ?? local.DATABASE_URL
    if (!database) throw new DrError('--database is required outside the local stack', 2)
    const bucket = args.bucket === 'objects' && local.OBJECT_STORAGE_BUCKET ? local.OBJECT_STORAGE_BUCKET : args.bucket
    const state = await deps.objectState(database, args.orgId, args.objectId)
    const why = refusal(state)
    if (why) throw new DrError(why)
    await provider.restoreObjectVersion(bucket, args.key, args.version)
    deps.print(`restored version ${args.version} of ${args.key} in ${bucket}`)
    deps.print('dr.restore.done kind=object')
    return 0
  } catch (err) {
    return reportError(err, deps.print, USAGE)
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
