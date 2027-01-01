/**
 * The open database of weaknesses, read once a day as whole files, one for each system of packages (SCN-4, https://google.github.io/osv.dev/data/#data-dumps).
 * So nobody outside learns which packages an organisation uses: what is asked for is the same for everybody.
 *
 * A file counts only as a whole. It is loaded onto the disk, its own sums are checked, and only then what changed is written. One that is broken, or that
 * suddenly holds much less, changes nothing: what was known yesterday stays, and the page says how old it is.
 */
import { open, mkdtemp, rm, type FileHandle } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Db } from '@nexgile/db'
import type { PackageEcosystem } from '@nexgile/shared/lock-packages'
import type { Logger } from '../../observability/logger.ts'
import { type Advisory, readAdvisory } from './advisory.ts'
import { BrokenZip, entriesOf, readEntry, type ZipEntry } from './zip-file.ts'

/** The systems whose packages are compared, by the names of the folders there. */
export const ADVISORY_ECOSYSTEMS = ['npm', 'PyPI', 'Maven', 'NuGet', 'Go', 'crates.io', 'Packagist', 'RubyGems'] as const satisfies readonly PackageEcosystem[]

export const ADVISORY_LIMITS = {
  everyMs: 24 * 3_600_000,
  /** After no answer or a broken file. */
  againMs: 3_600_000,
  /** One file is read by one copy of the platform, and may take so long. */
  readMs: 20 * 60_000,
  fileBytes: 2_000_000_000,
  entryBytes: 8_000_000,
  /** Entries that one statement writes. */
  atOnce: 500,
  /** Of the entries that were known, so many must still be there; a few may go at any time. */
  atLeast: 0.8,
  mayGo: 20,
  /** Entries that cannot be read, of all that are new. */
  unreadable: 0.05,
} as const

export interface AdvisoriesEnv {
  db: Db
  logger: Logger
  now: () => number
  /** Where the files are, without a slash at the end; null: no weaknesses are read. */
  advisoriesUrl: string | null
  fetch: typeof fetch
}
export type AdvisoriesRead = 'changed' | 'same' | 'trouble' | 'none' | { heldUntil: Date }
type Problem = 'away' | 'broken' | 'smaller'
class Trouble extends Error {
  constructor(readonly problem: Problem, message: string) {
    super(message)
  }
}


export async function readAdvisories({ db, logger, now, advisoriesUrl, fetch }: AdvisoriesEnv, ecosystem: PackageEcosystem, signal?: AbortSignal): Promise<AdvisoriesRead> {
  if (advisoriesUrl === null) return 'none'
  const from = now()
  const until = new Date(from + ADVISORY_LIMITS.readMs)
  const held = await db.system('security.findings', async (tx) => {
    // All rows: one file is read at a time, so that the moments of the changes come one after the other
    const rows = await tx.named('security.advisories_hold')<{ ecosystem: string; etag: string | null; entries: number; readingUntil: Date | null }>`select ecosystem, etag, entries, reading_until as "readingUntil" from advisory_reads order by ecosystem for update`
    const row = rows.find((one) => one.ecosystem === ecosystem)
    if (!row) return null
    const held = rows.find(({ readingUntil }) => readingUntil !== null && readingUntil.getTime() > from)
    if (held) return { heldUntil: held.readingUntil! }
    await tx.named('security.advisories_held')`update advisory_reads set reading_until = ${until} where ecosystem = ${ecosystem}`
    return row
  }, { name: 'security.advisories_hold' })
  if (!held) return 'none'
  if ('heldUntil' in held) return held
  const folder = await mkdtemp(join(tmpdir(), 'nexgile-advisories-'))
  let file: FileHandle | null = null
  try {
    const time = AbortSignal.any([AbortSignal.timeout(ADVISORY_LIMITS.readMs - 60_000), ...(signal ? [signal] : [])])
    const path = join(folder, 'all.zip')
    file = await open(path, 'w+')
    const loaded = await load(fetch, `${advisoriesUrl}/${encodeURIComponent(ecosystem)}/all.zip`, held.etag, file, time)
    const next = new Date(now() + ADVISORY_LIMITS.everyMs)
    if (loaded === 'same') {
      await db.system('security.findings', (tx) => tx.named('security.advisories_same')`update advisory_reads set read_at = ${new Date(now())}, next_read_at = ${next}, problem = null, problem_at = null where ecosystem = ${ecosystem}`, { name: 'security.advisories_same' })
      return 'same'
    }
    const wrote = await takeIn(db, file, loaded.bytes, ecosystem, held.entries, now, time)
    // Without an etag the last reading ended half way: what it wrote is a change as well
    const isChanged = wrote.changed + wrote.gone > 0 || held.etag === null
    const at = new Date(now())
    await db.system(
      'security.findings',
      (tx) => tx.named('security.advisories_read')`
        update advisory_reads set etag = ${loaded.etag}, entries = ${wrote.entries}, first_read_at = coalesce(first_read_at, ${at}), read_at = ${at}, next_read_at = ${next}, problem = null, problem_at = null,
          changed_at = case when ${isChanged} then greatest(${at}::timestamptz, (select max(r.changed_at) + interval '1 millisecond' from advisory_reads r)) else changed_at end where ecosystem = ${ecosystem}`,
      { name: 'security.advisories_read' },
    )
    logger.info('The known weaknesses of packages were read', { event: 'security.advisories.read', ecosystem, entries: wrote.entries, changed: wrote.changed, gone: wrote.gone, unreadable: wrote.unreadable, ms: now() - from })
    return isChanged ? 'changed' : 'same'
  } catch (error) {
    const problem: Problem | null = error instanceof Trouble ? error.problem : error instanceof BrokenZip ? 'broken' : null
    if (!problem) throw error
    logger.warn('The known weaknesses of packages were not read: those of the last time stay', { event: 'security.advisories.trouble', ecosystem, problem, message: (error as Error).message })
    await db.system(
      'security.findings',
      (tx) => tx.named('security.advisories_trouble')`
        update advisory_reads set next_read_at = ${new Date(now() + ADVISORY_LIMITS.againMs)}, problem_at = case when problem = ${problem} then problem_at else ${new Date(now())} end, problem = ${problem} where ecosystem = ${ecosystem}`,
      { name: 'security.advisories_trouble' },
    )
    return 'trouble'
  } finally {
    await file?.close()
    await rm(folder, { recursive: true, force: true })
    await db.system('security.findings', (tx) => tx.named('security.advisories_release')`update advisory_reads set reading_until = null where ecosystem = ${ecosystem} and reading_until = ${until}`, { name: 'security.advisories_release' })
  }
}

async function load(fetch: AdvisoriesEnv['fetch'], url: string, etag: string | null, file: FileHandle, signal: AbortSignal): Promise<'same' | { etag: string | null; bytes: number }> {
  let bytes = 0
  try {
    const answer = await fetch(url, { headers: { accept: 'application/zip', ...(etag ? { 'if-none-match': etag } : {}) }, redirect: 'error', signal })
    if (answer.status === 304) return 'same'
    if (!answer.ok || !answer.body) throw new Trouble('away', `status ${answer.status}`)
    for await (const piece of answer.body as unknown as AsyncIterable<Uint8Array>) {
      bytes += piece.byteLength
      if (bytes > ADVISORY_LIMITS.fileBytes) throw new Trouble('broken', 'the file is too large')
      await file.write(piece)
    }
    const said = Number(answer.headers.get('content-length') ?? bytes)
    if (!answer.headers.get('content-encoding') && said !== bytes) throw new Trouble('away', 'the file came only in part')
    return { etag: answer.headers.get('etag')?.slice(0, 300) ?? null, bytes }
  } catch (error) {
    throw error instanceof Trouble ? error : new Trouble('away', error instanceof Error ? error.name : 'no answer')
  }
}

const pause = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

async function takeIn(db: Db, file: FileHandle, size: number, ecosystem: PackageEcosystem, known: number, now: () => number, signal: AbortSignal): Promise<{ entries: number; changed: number; gone: number; unreadable: number }> {
  const waiting = new Map<string, ZipEntry>()
  for await (const part of entriesOf(file, size)) {
    for (const entry of part) if (entry.name.endsWith('.json') && !entry.name.includes('/')) waiting.set(entry.name.slice(0, -5), entry)
    await pause()
  }
  const entries = waiting.size
  if (entries === 0 || (entries < known * ADVISORY_LIMITS.atLeast && known - entries > ADVISORY_LIMITS.mayGo)) throw new Trouble('smaller', `${entries} entries instead of ${known}`)
  // What is there with the same sum stays as it is; what is not in the file any more goes
  const gone: string[] = []
  for (let after = ''; ; ) {
    const rows: Array<{ id: string; crc: string }> = await db.system('security.findings', (tx) => tx.named('security.advisories_known')<{ id: string; crc: string }>`select id, crc::text as crc from advisories where ecosystem = ${ecosystem} and id > ${after} order by id limit 20000`, { name: 'security.advisories_known' })
    for (const { id, crc } of rows) {
      const entry = waiting.get(id)
      if (!entry) gone.push(id)
      else if (String(entry.crc) === crc) waiting.delete(id)
    }
    if (rows.length < 20_000) break
    after = rows.at(-1)!.id
  }
  const changed = [...waiting.entries()]
  // First everything is opened once: a broken file changes nothing
  let unreadable = 0
  const read = async ([id, entry]: [string, ZipEntry]): Promise<Advisory | null> => {
    const bytes = await readEntry(file, entry, ADVISORY_LIMITS.entryBytes)
    const advisory = bytes && readAdvisory(ecosystem, bytes.toString('utf8'))
    return advisory?.id === id ? advisory : null
  }
  for (const [i, one] of changed.entries()) {
    if (!(await read(one))) unreadable++
    if (i % 200 === 0) signal.throwIfAborted()
  }
  if (unreadable > Math.max(3, changed.length * ADVISORY_LIMITS.unreadable)) throw new Trouble('broken', `${unreadable} of ${changed.length} entries cannot be read`)
  if (changed.length + gone.length > 0) await db.system('security.findings', (tx) => tx.named('security.advisories_begin')`update advisory_reads set etag = null where ecosystem = ${ecosystem}`, { name: 'security.advisories_begin' })
  for (let i = 0; i < changed.length; i += ADVISORY_LIMITS.atOnce) {
    signal.throwIfAborted()
    const rows: Array<{ crc: number; advisory: Advisory }> = []
    for (const one of changed.slice(i, i + ADVISORY_LIMITS.atOnce)) {
      const advisory = await read(one)
      if (advisory) rows.push({ crc: one[1].crc, advisory })
    }
    await write(db, ecosystem, rows, { now: new Date(now()), isFirst: known === 0 })
  }
  for (let i = 0; i < gone.length; i += ADVISORY_LIMITS.atOnce) {
    await db.system('security.findings', (tx) => tx.named('security.advisories_gone')`delete from advisories where ecosystem = ${ecosystem} and id = any(array(select jsonb_array_elements_text(${JSON.stringify(gone.slice(i, i + ADVISORY_LIMITS.atOnce))}::text::jsonb)))`, { name: 'security.advisories_gone' })
  }
  return { entries, changed: changed.length - unreadable, gone: gone.length, unreadable }
}

/** `isFirst`: the whole database comes for the first time, so each entry is as new as the day on which it was published. */
async function write(db: Db, ecosystem: PackageEcosystem, rows: ReadonlyArray<{ crc: number; advisory: Advisory }>, { now, isFirst }: { now: Date; isFirst: boolean }): Promise<void> {
  const own = rows.map(({ crc, advisory: a }) => ({
    id: a.id, crc, is_withdrawn: a.isWithdrawn, aliases: a.aliases, severity: a.severity, is_malicious: a.isMalicious, summary: a.summary, published_at: a.publishedAt, modified_at: a.modifiedAt,
    new_at: isFirst && a.publishedAt !== null && Date.parse(a.publishedAt) < now.getTime() ? a.publishedAt : now.toISOString(),
  }))
  const ranges = rows.flatMap(({ advisory: a }) => (a.isWithdrawn ? [] : a.packages.map(({ key, name, weak }) => ({ advisory_id: a.id, name_key: key, name, weak }))))
  await db.system(
    'security.findings',
    async (tx) => {
      await tx.named('security.advisories_write')`
        insert into advisories (ecosystem, id, crc, is_withdrawn, aliases, severity, is_malicious, summary, published_at, modified_at, new_at)
        select ${ecosystem}, n.id, n.crc, n.is_withdrawn, array(select jsonb_array_elements_text(n.aliases)), n.severity, n.is_malicious, n.summary, n.published_at, n.modified_at, n.new_at
        from jsonb_to_recordset(${JSON.stringify(own)}::text::jsonb) as n(id text, crc bigint, is_withdrawn boolean, aliases jsonb, severity text, is_malicious boolean, summary text, published_at timestamptz, modified_at timestamptz, new_at timestamptz)
        on conflict (ecosystem, id) do update set crc = excluded.crc, is_withdrawn = excluded.is_withdrawn, aliases = excluded.aliases, severity = excluded.severity, is_malicious = excluded.is_malicious, summary = excluded.summary,
          published_at = excluded.published_at, modified_at = excluded.modified_at`
      await tx.named('security.advisories_ranges_gone')`delete from advisory_ranges where ecosystem = ${ecosystem} and advisory_id = any(array(select jsonb_array_elements_text(${JSON.stringify(own.map(({ id }) => id))}::text::jsonb)))`
      await tx.named('security.advisories_ranges')`
        insert into advisory_ranges (ecosystem, name_key, advisory_id, name, weak)
        select ${ecosystem}, n.name_key, n.advisory_id, n.name, n.weak from jsonb_to_recordset(${JSON.stringify(ranges)}::text::jsonb) as n(name_key text, advisory_id text, name text, weak jsonb)`
    },
    { name: 'security.advisories_write' },
  )
}
