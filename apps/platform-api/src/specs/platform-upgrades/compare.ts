/**
 * An inventory against the vendor's notes (IMP-9 step 3), at the end of the job that made it (`read.ts`): by name, and by the
 * versions of Salesforce's API. No model is asked, so the same notes and the same repositories give the same answer.
 *
 * - The notes are read as the person who asked may read them: a file that person cannot open is `not_read`, which the page says.
 * - What somebody said of a component stays. When the component or what the notes name of it is another one, it needs another look
 *   (`outdated`), and "nothing to do" does not count until then.
 * - Only names are kept, with their passage: never a sentence of the notes.
 */
import type { OrgTx } from '@nexgile/db'
import type { Platform } from '@nexgile/platform-client'
import { foundIn, saidAbout, verdictOf, verdictOfCalls, type NotedAt } from '@nexgile/shared/platform-inventory'
import type { JobContext } from '../../jobs/registry.ts'
import type { PlatformEnv, PlatformThreads } from './read.ts'
import * as store from './store.ts'

/** Components looked at in one query. */
const PAGE = 2_000
/** Passages looked through at a time. */
const PASSAGES = 400

export const failWaiting = (tx: OrgTx, projectId: string): Promise<void> => store.failUpgrades(tx, projectId)

/** The names of the notes, and the version of each file that was read. */
async function readNotes(env: PlatformEnv, threads: PlatformThreads, orgId: string, projectId: string, upgrade: { id: string; platform: Platform; askedBy: string | null }) {
  const { passages, versions } = await env.db.withOrg(
    orgId,
    async (tx) => {
      const files = (await store.notesOf(tx, upgrade.id)).map((n) => n.fileId)
      const { askedBy } = upgrade
      const passages = askedBy === null ? [] : await tx.readFilesAs({ userId: askedBy }, () => store.passagesOf(tx, projectId, files))
      const versions = new Map<string, { version: number; passages: number }>()
      for (const p of passages) versions.set(p.file, { version: p.version, passages: (versions.get(p.file)?.passages ?? 0) + 1 })
      return { passages, versions }
    },
    { name: 'specs.platform_upgrades.notes', ...(upgrade.askedBy ? { userId: upgrade.askedBy } : {}) },
  )
  const names = new Map<string, NotedAt[]>()
  for (let at = 0; at < passages.length; at += PASSAGES) {
    const found = await threads.run('names', { platform: upgrade.platform, passages: passages.slice(at, at + PASSAGES).map(({ file, ordinal, heading, text }) => ({ file, ordinal, heading, text })) })
    for (const [name, places] of found) names.set(name, [...(names.get(name) ?? []), ...places].sort((a, b) => Number(b.goes) - Number(a.goes)))
  }
  return { names, versions }
}

interface Found {
  finding: Pick<store.FindingRow, 'repositoryId' | 'key' | 'found' | 'names'>
  /** What somebody would speak about now. */
  about: string
}

export const aboutOf = (print: string, names: ReadonlyArray<{ name: string; goes: boolean }>): string => new Bun.CryptoHasher('sha256').update(saidAbout(print, names)).digest('hex').slice(0, 32)

async function compareUpgrade(env: PlatformEnv, threads: PlatformThreads, orgId: string, projectId: string, inventoryId: string, upgrade: { id: string; platform: Platform; askedBy: string | null }) {
  const inOrg = <T>(name: string, fn: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, fn, { name: `specs.platform_upgrades.${name}` })
  const { names, versions } = await readNotes(env, threads, orgId, projectId, upgrade)
  const found = new Map<string, Found>()
  /** Of each component, also of those that nothing was found of: what was said of it is held against it. */
  let after: string | null = null
  for (;;) {
    const page: store.Named[] = await inOrg('uses', (tx) => store.usesOf(tx, inventoryId, upgrade.platform, after, PAGE))
    for (const o of page) {
      const byName = foundIn(o.uses, names)
      const kept = (byName?.names ?? []).map((n): store.KeptName => ({ name: n.shown, goes: n.goes, file: n.file, passage: n.ordinal }))
      const byCall = verdictOfCalls(o.calls)
      const verdict = byName?.verdict === 'touched' || byCall === 'touched' ? 'touched' : (byName?.verdict ?? byCall)
      found.set(`${o.repositoryId} ${o.key}`, { finding: { repositoryId: o.repositoryId, key: o.key, found: verdict, names: kept }, about: aboutOf(o.print, kept) })
    }
    if (page.length < PAGE) break
    after = page.at(-1)!.id
  }
  return inOrg('compared', async (tx) => {
    // deleted meanwhile
    if (!(await store.lockUpgrade(tx, projectId, upgrade.id))) return null
    const before = new Map((await store.findingsOf(tx, upgrade.id)).map((f) => [`${f.repositoryId} ${f.key}`, f]))
    const rows: store.FindingRow[] = []
    for (const [id, { finding, about }] of found) {
      const said = before.get(id)
      if (finding.found === null && !said) continue
      const outdated = said?.said != null && said.saidAbout !== about
      rows.push({
        ...(said ?? { said: null, reason: null, saidBy: null, agent: false, saidAt: null, saidAbout: null, saidFile: null, saidPassage: null }),
        ...finding,
        outdated,
        isThere: true,
        verdict: verdictOf(finding.found, said?.said ? { verdict: said.said, agent: said.agent, outdated } : null),
      })
    }
    // of a component that is not there now, what somebody said is kept: it may come back with its repository
    for (const [id, f] of before) if (!found.has(id)) rows.push({ ...f, found: null, names: [], verdict: f.said ? f.verdict : null, isThere: false })
    await store.writeFindings(tx, projectId, upgrade.id, rows)
    await store.setNoteStates(tx, upgrade.id, versions)
    await store.finishUpgrade(tx, upgrade.id, inventoryId, new Date(env.now()))
    return { objects: found.size, touched: rows.filter((r) => r.verdict === 'touched').length, maybe: rows.filter((r) => r.verdict === 'maybe').length, notes: versions.size }
  })
}

/** Compares each upgrade of the project that waits with the inventory that was just made. */
export async function compareWaiting(env: PlatformEnv, threads: PlatformThreads, orgId: string, projectId: string, inventoryId: string, job: Pick<JobContext, 'log'>): Promise<void> {
  const waiting = await env.db.withOrg(orgId, (tx) => store.waitingUpgrades(tx, projectId), { name: 'specs.platform_upgrades.waiting' })
  for (const upgrade of waiting) {
    const started = env.now()
    const done = await compareUpgrade(env, threads, orgId, projectId, inventoryId, upgrade)
    if (done) job.log.info('An upgrade is compared', { event: 'specs.platform_upgrades.compared', project_id: projectId, upgrade_id: upgrade.id, platform: upgrade.platform, ...done, ms: env.now() - started })
  }
}
