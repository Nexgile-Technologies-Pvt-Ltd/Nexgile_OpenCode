/**
 * The audit log's operator script (PLT-10). Run from the package folder (PLT-01 step 2):
 *
 *   cd apps/platform-api && bun scripts/audit.ts verify --all
 *   cd apps/platform-api && bun scripts/audit.ts catalogue --markdown
 *
 * Commands:
 * - `verify --org <id> | --platform | --all`: walk the chain(s) in `seq` order from the genesis hash, or from the
 *   newest retention anchor, recomputing every hash. Prints one line per chain (`ok …` or `BROKEN … at seq <n>: …`)
 *   and exits 1 when any chain is broken. Reads DATABASE_URL (and DATABASE_SYSTEM_URL, required outside development
 *   and test) and NEXGILE_ENV; it only reads.
 * - `catalogue --markdown`: the catalogue as the Markdown table of docs/cloud/audit-log.md (a test keeps it current);
 *   `catalogue` alone prints one action per line.
 *
 * Exit codes: 0 success, 1 a chain is broken (or the database cannot be reached), 2 a usage error.
 */
import { createDb, type Db, type DbEnv } from '@nexgile/db'
import { AUDIT_ACTIONS, catalogueMarkdown } from '../src/audit/catalogue.ts'
import { PLATFORM_CHAIN_ID } from '../src/audit/canonical.ts'
import { listChains, verifyChain, type ChainVerifyResult } from '../src/audit/verify.ts'

export const AUDIT_SCRIPT_USAGE = 'Usage: bun scripts/audit.ts verify (--org <id> | --platform | --all) | catalogue [--markdown]'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ENVS: readonly DbEnv[] = ['development', 'test', 'staging', 'production']

export interface ScriptIo {
  out(line: string): void
  err(line: string): void
}

export function verifyLine(r: ChainVerifyResult): string {
  const name = r.chainId === PLATFORM_CHAIN_ID ? `platform chain ${r.chainId}` : `chain ${r.chainId}`
  if (r.ok) return `ok ${name}: ${r.rows} rows checked, seq ${r.fromSeq}..${r.lastSeq}`
  return `BROKEN ${name} at seq ${r.brokenAtSeq}: ${r.reason}`
}

async function openDb(env: Record<string, string | undefined>): Promise<Db> {
  const url = env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set')
  const dbEnv = (env.NEXGILE_ENV ?? 'development') as DbEnv
  if (!ENVS.includes(dbEnv)) throw new Error(`NEXGILE_ENV must be one of ${ENVS.join(', ')}`)
  return createDb({ url, systemUrl: env.DATABASE_SYSTEM_URL ?? null, env: dbEnv, poolMax: 2 })
}

export async function runAuditScript(argv: string[], io: ScriptIo, env: Record<string, string | undefined> = process.env, dbOverride?: Db): Promise<number> {
  const [command, ...rest] = argv
  switch (command) {
    case 'catalogue': {
      if (rest.length > 1 || (rest[0] !== undefined && rest[0] !== '--markdown')) {
        io.err(AUDIT_SCRIPT_USAGE)
        return 2
      }
      if (rest[0] === '--markdown') io.out(catalogueMarkdown())
      else for (const action of Object.keys(AUDIT_ACTIONS)) io.out(action)
      return 0
    }
    case 'verify': {
      let target: { kind: 'all' } | { kind: 'chain'; id: string } | null = null
      if (rest.length === 1 && rest[0] === '--all') target = { kind: 'all' }
      else if (rest.length === 1 && rest[0] === '--platform') target = { kind: 'chain', id: PLATFORM_CHAIN_ID }
      else if (rest.length === 2 && rest[0] === '--org' && UUID.test(rest[1] ?? '')) target = { kind: 'chain', id: rest[1]!.toLowerCase() }
      if (!target) {
        io.err(AUDIT_SCRIPT_USAGE)
        return 2
      }
      let db: Db
      try {
        db = dbOverride ?? (await openDb(env))
      } catch (err) {
        io.err(`audit verify: ${(err as Error).message}`)
        return 1
      }
      try {
        const chains = target.kind === 'all' ? await listChains(db) : [target.id]
        let broken = 0
        for (const chainId of chains) {
          const r = await verifyChain(db, chainId)
          if (!r.ok) broken++
          ;(r.ok ? io.out : io.err)(verifyLine(r))
        }
        io.out(`${chains.length} chain(s) checked, ${broken} broken`)
        return broken > 0 ? 1 : 0
      } catch (err) {
        io.err(`audit verify: ${(err as Error).message}`)
        return 1
      } finally {
        if (!dbOverride) await db.close()
      }
    }
    default:
      io.err(AUDIT_SCRIPT_USAGE)
      return 2
  }
}

if (import.meta.main) {
  const code = await runAuditScript(process.argv.slice(2), { out: (l) => console.log(l), err: (l) => console.error(l) })
  process.exit(code)
}
