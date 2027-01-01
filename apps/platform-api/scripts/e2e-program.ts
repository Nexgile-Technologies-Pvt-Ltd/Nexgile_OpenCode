/**
 * What the browser tests of the web app do again and again beside the page, from one start (apps/web/e2e/support/admin.ts): the switches
 * of a team (`admin flags set`), the text and the lock of a document before anyone opened it (scripts/spec-texts.ts), a notification to somebody
 * (scripts/dev-notify.ts), and that the open database of
 * weaknesses is read now and not tomorrow (SCN-4; on the local stack a made-up one). A start costs
 * two to five seconds of a processor and a test does several of these, so a third of the machine went into starts. Run it from
 * apps/platform-api with `--env-file=../../infra/.env.local`.
 *
 * Each line of its input is `{ "id": 1, "args": ["flag", "studio.enabled", "--allow-org", "acme-dev", …] }` or
 * `{ "id": 2, "args": ["seed", "--org", …] }` or `{ "id": 3, "args": ["parts", "on"] }`
 * or `{ "id": 4, "args": ["notify", "--org", …] }`, and each line of its output is the answer: `{ "id": 1, "code": 0, "out": "…", "err": "…" }`.
 * One after the other. A switch is changed by the CLI's own `runAdmin`, so with its checks, its audit entry and its codes. It can do
 * nothing else, and ends with its input.
 */
import { createInterface } from 'node:readline'
import { createJobQueue } from '@nexgile/db'
import { runAdmin } from '../src/admin/cli.ts'
import { FLAGS } from '../src/flags/registry.ts'
import { ADVISORY_ECOSYSTEMS } from '../src/security/packages/advisories.ts'
import { ADVISORIES_READ_JOB, PACKAGES_DUE_JOB } from '../src/security/packages/jobs.ts'
import { isTextCommand, TextArgumentsError, textsJob, withDatabase } from './spec-texts.ts'

interface Said {
  code: number
  out: string
  err: string
}

async function flag(args: readonly string[]): Promise<Said> {
  const out: string[] = []
  const err: string[] = []
  const code = await runAdmin(['flags', 'set', ...args], process.env, { io: { out: (said) => out.push(said), err: (said) => err.push(said) } })
  return { code, out: out.join('\n'), err: err.join('\n') }
}

async function notify(args: readonly string[]): Promise<Said> {
  const { runDevNotifyScript } = await import('./dev-notify.ts')
  const out: string[] = []
  const err: string[] = []
  const code = await runDevNotifyScript(args, { io: { out: (said) => out.push(said), err: (said) => err.push(said) } })
  return { code, out: out.join('\n'), err: err.join('\n') }
}

/**
 * The day of one file of weaknesses is over, and the job that looks for that runs now. With an organisation the answer says whether the
 * file was read since, and every repository of that organisation was compared with it.
 */
async function weaknesses(system: string | undefined, orgId: string | undefined): Promise<Said> {
  if (!ADVISORY_ECOSYSTEMS.some((one) => one === system)) return { code: 2, out: '', err: `the systems are ${ADVISORY_ECOSYSTEMS.join(', ')}` }
  const out = await withDatabase(async (db) => {
    if (orgId !== undefined) {
      const [row] = await db.withOrg(orgId, (tx) => tx.named('e2e.advisories_compared')<{ isCompared: boolean }>`
        select exists (select 1 from advisory_reads where ecosystem = ${system!} and next_read_at > now() and reading_until is null)
          and not exists (select 1 from security_package_places p where p.org_id = ${orgId} and p.kind = 'main' and p.first_read_at is not null and (p.advisories_at is null or p.advisories_at < (select max(changed_at) from advisory_reads)))
          as "isCompared"`, { name: 'e2e.advisories_compared' })
      const open = await db.system('security.findings', (tx) => tx.named('e2e.advisories_open')`select 1 from jobs where kind in (${PACKAGES_DUE_JOB}, ${ADVISORIES_READ_JOB}) and status in ('queued', 'running') and run_at <= now() limit 1`, { name: 'e2e.advisories_open' })
      if (row!.isCompared && open.length === 0) return 'compared'
      // the job looks every minute: a test does not wait for that
      if (open.length === 0) await createJobQueue(db).enqueue({ kind: PACKAGES_DUE_JOB, payload: {}, isSoon: true })
      return 'not yet'
    }
    const rows = await db.system('security.findings', (tx) => tx.named('e2e.advisories_due')`update advisory_reads set next_read_at = 'epoch' where ecosystem = ${system!} returning ecosystem`, { name: 'e2e.advisories_due' })
    await createJobQueue(db).enqueue({ kind: PACKAGES_DUE_JOB, payload: {}, isSoon: true })
    return rows.length > 0 ? 'due' : 'not read yet: it is read for the first time now'
  })
  return { code: 0, out, err: '' }
}

/** Not parts of the product: while the first one is on, only who was invited gets an account. */
const NO_PARTS: readonly string[] = ['cloud.beta_allowlist']

/** What is said of every part: for everybody, or for the one organisation that is named, which has all of them, none of them, or what everybody has. */
const PARTS_TO: Readonly<Record<string, (org: string) => string[]>> = {
  on: (org) => (org ? ['--allow-org', org] : ['--percent', '100']),
  off: (org) => (org ? ['--deny-org', org] : ['--percent', 'none']),
  asBefore: (org) => ['--remove-allow-org', org, '--remove-deny-org', org],
}

/** Every part of Cowork and Settings that is delivered off, for everybody or as it was before (apps/web/e2e/support/parts.ts), or for one organisation. */
async function parts(to: string | undefined, org = ''): Promise<Said> {
  const options = PARTS_TO[to ?? '']
  if (!options || (to === 'asBefore' && !org)) return { code: 2, out: '', err: 'parts takes on, off, or asBefore and an organisation' }
  const keys = FLAGS.filter((one) => one.key.startsWith('cloud.') && !one.defaultOn && !NO_PARTS.includes(one.key)).map((one) => one.key)
  for (const key of keys) {
    const said = await flag([key, '--enabled', 'true', ...options(org), '--reason', 'e2e', '--operator', 'e2e@example.test'])
    if (said.code !== 0) return said
  }
  return { code: 0, out: keys.join('\n'), err: '' }
}

async function answer([command, ...args]: readonly string[]): Promise<Said> {
  try {
    if (command === 'flag') return await flag(args)
    if (command === 'notify') return await notify(args)
    if (command === 'parts') return await parts(args[0], args[1])
    if (command === 'weaknesses') return await weaknesses(args[0], args[1])
    if (isTextCommand(command)) return { code: 0, out: await withDatabase(textsJob(command, args)), err: '' }
    return { code: 2, out: '', err: `unknown command ${String(command).slice(0, 40)}` }
  } catch (error) {
    return { code: error instanceof TextArgumentsError ? 2 : 1, out: '', err: error instanceof Error ? error.message : String(error) }
  }
}

for await (const line of createInterface({ input: process.stdin })) {
  if (line.trim() === '') continue
  const { id, args } = JSON.parse(line) as { id: number; args: string[] }
  process.stdout.write(`${JSON.stringify({ id, ...(await answer(args)) })}\n`)
}
