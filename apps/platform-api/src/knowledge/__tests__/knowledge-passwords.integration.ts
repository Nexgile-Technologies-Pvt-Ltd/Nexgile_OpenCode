/**
 * Locked knowledge files against PostgreSQL (DRD-13): a private project with an Editor and a Viewer, the objects service
 * on the in-memory store, and the converter as its own process.
 *
 * - A Word file and a PDF with a password end `failed` / `needs_password`; the right password makes them ready and found,
 *   a wrong one says so; the fallback job finds nothing to do; the stored file stays locked.
 * - A new version asks again, also when it is the one that somebody enters the password for.
 * - Five tries in ten minutes for a file, whoever enters it; rights; the kill switch; an old Office file.
 * - Personal data that somebody has to decide about first, an instance that stops and one that is gone: the file asks for
 *   its password again. A converter that does not answer is tried again with it.
 * - The passwords are in no table (jobs and audit log among them), no log line and no answer.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, spyOn, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { KnowledgeFile, KnowledgeFileDetail, PERSONAL_DATA_KINDS } from '@nexgile/platform-client'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { Lifecycle } from '../../lifecycle.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember } from '../../specs/store.ts'
import { ExtractUnavailable, processExtractor, type KnowledgeExtractor } from '../extractor.ts'
import { conversionPlaces, createIngestHandler } from '../ingest.ts'
import { PASSWORD_WAIT_MS } from '../passwords.ts'
import { INGEST_JOB } from '../queue.ts'

setDefaultTimeout(60_000)

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const PDF = 'application/pdf'
/** The password of the fixtures (`make-locked.py`), and wrong ones that no other text of the tests has. */
const RIGHT = 'maple-42'
const WRONG = ['walnut-pw-7731', 'пароль-7731-é', `${'long-pw-7731'.repeat(22)}`]
const locked = (name: string) => new Uint8Array(readFileSync(join(import.meta.dir, '../../../../../packages/file-readers/src/__tests__/fixtures', 'locked', name)))
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')

let w: OrgsWorld
let A = ''
let project = ''
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'outsider', Person>
const extractor = processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 })

const files = () => `/api/v1/orgs/${A}/spec-projects/${project}/knowledge`
const file = (fileId: string) => `/api/v1/orgs/${A}/knowledge/${fileId}`
const enter = (fileId: string, password: string, o: { who?: Person; version?: number; app?: Pick<WorldApp, 'call'> } = {}) =>
  (o.app ?? w).call(o.who ?? P.editor, 'POST', `${file(fileId)}/password`, { version: o.version ?? 1, password })

beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'lock')
  A = c.orgA.id
  Object.assign(P, { owner: c.members.A.owner, admin: c.members.A.admin, editor: c.members.A.editor, viewer: c.members.A.viewer, outsider: c.members.B.owner })
  const owner = { userId: P.owner.userId, source: 'person' as const }
  project = await w.t.db.withOrg(
    A,
    async (tx) => {
      const sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
      const made = await createProject(tx, sctx, owner, { name: 'Locked files', key: 'LCK', description: 'DRD-13', visibility: 'private' })
      await putMember(tx, sctx, owner, made.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, made.id, P.viewer.userId, 'viewer')
      return made.id
    },
    { userId: P.owner.userId },
  )
  await policy('allow')
}, 120_000)
afterAll(async () => {
  await w?.close()
})
beforeEach(() => {
  w.clock.now += 3_601_000
})

async function policy(rule: 'allow' | 'ask'): Promise<void> {
  const res = await w.call(P.admin, 'PUT', `/api/v1/orgs/${A}/settings/personal-data`, { policy: Object.fromEntries(PERSONAL_DATA_KINDS.map((k) => [k, rule])) })
  expect(res.status).toBe(200)
}

const ingest = createIngestHandler(
  () => ({ objects: w.deps.objects, extractor, config: { fileMaxBytes: 50 * 1024 * 1024, versionsKept: 20, ingestConcurrency: 2 }, enabled: () => true, auditSink: w.deps.auditSink }),
  conversionPlaces(() => 2),
)
/** Runs the queued conversions of a file that are due at a time; what each answered. */
async function work(fileId: string, at: number): Promise<string[]> {
  const jobs = (await w.t.admin`select id, payload from jobs where kind = ${INGEST_JOB} and status = 'queued' and payload->>'fileId' = ${fileId} and run_at <= ${new Date(at)} order by created_at, id`) as Array<{ id: string; payload: Record<string, unknown> }>
  const out: string[] = []
  for (const job of jobs) {
    out.push(await ingest(job.payload, { orgId: A, db: w.t.db, log: w.deps.logger, signal: new AbortController().signal, attempt: 1, maxAttempts: 3, now: () => new Date(w.clock.now) }))
    await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
  }
  return out
}

/** Uploads a file or a new version of it, and converts it. */
async function upload(name: string, bytes: Uint8Array, contentType: string): Promise<string> {
  const res = await w.call(P.editor, 'POST', files(), { files: [{ name, contentType, sizeBytes: bytes.byteLength, sha256: sha(bytes) }] })
  expect([res.status, res.body.error]).toEqual([201, undefined])
  const sent = res.body.uploads[0] as { fileId: string; objectId: string; url: string; headers: Record<string, string> }
  expect((await w.fetch(sent.url, { method: 'PUT', headers: { ...sent.headers, 'content-length': String(bytes.byteLength) }, body: bytes })).status).toBe(200)
  expect((await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/objects/${sent.objectId}/complete`)).status).toBe(200)
  await w.deps.objects.verify(A, sent.objectId)
  await work(sent.fileId, Date.now() + 60_000)
  return sent.fileId
}
const detail = async (fileId: string) => {
  const res = await w.call(P.viewer, 'GET', file(fileId))
  expect(res.status).toBe(200)
  return KnowledgeFileDetail.parse(res.body)
}
const state = async (fileId: string) => {
  const { status, failedReason } = (await detail(fileId)).file
  return failedReason ?? status
}
/** What became of the file, once it is read. */
async function result(fileId: string): Promise<string> {
  for (let i = 0; i < 400; i++) {
    const [row] = (await w.t.admin`select status from knowledge_files where id = ${fileId}`) as Array<{ status: string }>
    if (row!.status !== 'processing') return state(fileId)
    await Bun.sleep(50)
  }
  throw new Error('the file is still being read')
}
const found = async (q: string) => ((await w.call(P.viewer, 'GET', `${files()}/search?q=${encodeURIComponent(q)}`)).body.hits as Array<{ name: string }>).map((h) => h.name)
const waitingJobs = async (fileId: string) => (await w.t.admin`select run_at as at, payload from jobs where kind = ${INGEST_JOB} and status = 'queued' and payload->>'fileId' = ${fileId} order by run_at`) as Array<{ at: Date; payload: Record<string, unknown> }>

describe('entering the password', () => {
  for (const [name, type, source, words] of [
    ['Letter.docx', DOCX, 'letter.docx', 'late deliveries'],
    ['Limits.pdf', PDF, 'rate-limits.pdf', 'burst allowance'],
  ] as const) {
    test(`${name}: needs one, a wrong one says so, the right one makes it ready and found`, async () => {
      const bytes = locked(source)
      const id = await upload(name, bytes, type)
      expect((await detail(id)).file).toMatchObject({ status: 'failed', failedReason: 'needs_password', readingReport: [] })
      expect(await found(words)).not.toContain(name)

      const wrong = await enter(id, WRONG[0]!)
      expect([wrong.status, KnowledgeFile.parse(wrong.body.file).status]).toEqual([202, 'processing'])
      expect(await result(id)).toBe('wrong_password')

      w.clock.now += 1000
      expect((await enter(id, RIGHT)).status).toBe(202)
      expect(await result(id)).toBe('ready')
      expect(await found(words)).toContain(name)
      // what was uploaded is what is stored
      const [version] = (await w.t.admin`select encode(o.sha256, 'hex') as sha256, o.size_bytes::int as size from knowledge_versions v join objects o on o.id = v.object_id where v.file_id = ${id}`) as Array<{ sha256: string; size: number }>
      expect(version).toEqual({ sha256: sha(bytes), size: bytes.byteLength })
      const audited = (await w.t.admin`select actor_id as actor, details from audit_events where org_id = ${A} and action = 'specs.knowledge.password_entered' and target_id = ${id}`) as Array<{ actor: string; details: unknown }>
      expect(audited.map((r) => [r.actor, r.details])).toEqual([[P.editor.userId, { version: 1 }], [P.editor.userId, { version: 1 }]])

      // the jobs that were queued in case the instance goes away find a file that was read
      const jobs = await waitingJobs(id)
      expect(jobs.map((j) => [j.at.getTime(), j.payload])).toEqual([[w.clock.now - 1000 + PASSWORD_WAIT_MS, { fileId: id, version: 1 }], [w.clock.now + PASSWORD_WAIT_MS, { fileId: id, version: 1 }]])
      expect(await work(id, w.clock.now + PASSWORD_WAIT_MS)).toEqual(['skipped', 'skipped'])
      expect(await state(id)).toBe('ready')
      const again = await enter(id, RIGHT)
      expect([again.status, again.body.error.details]).toEqual([409, { reason: 'no_password_needed' }])
    })
  }

  test('a new version asks again; the password for the version before is not used for it', async () => {
    const [{ id }] = (await w.t.admin`select id from knowledge_files where name = 'Limits.pdf'`) as Array<{ id: string }>
    expect(await upload('Limits.pdf', locked('rate-limits-2005.pdf'), PDF)).toBe(id!)
    expect(await state(id!)).toBe('needs_password')
    const old = await enter(id!, RIGHT)
    expect([old.status, old.body.error.details]).toEqual([409, { reason: 'newer_version' }])
    expect((await enter(id!, RIGHT, { version: 2 })).status).toBe(202)
    expect(await result(id!)).toBe('ready')
    expect((await detail(id!)).file.currentVersion).toBe(2)
  })

  test('a file that opens without a password is not asked for one', async () => {
    const id = await upload('Owner.pdf', locked('owner-only.pdf'), PDF)
    expect(await state(id)).toBe('ready')
    expect((await enter(id, RIGHT)).status).toBe(409)
  })

  test('an old Excel file only says that it needs one', async () => {
    // Taken where LibreOffice is missing too: the password is found in the file itself, whatever LibreOffice answers
    const which = spyOn(Bun, 'which').mockReturnValue('/usr/bin/soffice')
    const id = await upload('Old.xls', locked('pricing.xls'), 'application/vnd.ms-excel').finally(() => which.mockRestore())
    expect(await state(id)).toBe('needs_password')
    const res = await enter(id, RIGHT)
    expect([res.status, res.body.error.details]).toEqual([409, { reason: 'no_password_needed' }])
  })
})

describe('who may, and how often', () => {
  test('the sixth try within ten minutes is refused, whoever enters it; the next ten minutes start again', async () => {
    const id = await upload('Often.pdf', locked('rate-limits.pdf'), PDF)
    for (let i = 0; i < 5; i++) {
      expect((await enter(id, WRONG[i % 2]!, { who: i % 2 ? P.owner : P.editor })).status).toBe(202)
      expect(await result(id)).toBe('wrong_password')
      w.clock.now += 60_000
    }
    const sixth = await enter(id, RIGHT, { who: P.owner })
    expect([sixth.status, sixth.body.error, sixth.headers.get('retry-after')]).toMatchObject([429, { code: 'rate_limited', details: { reason: 'password_tries' } }, '300'])
    expect(await state(id)).toBe('wrong_password')
    // another file is another count
    const other = await upload('Often too.pdf', locked('rate-limits.pdf'), PDF)
    expect((await enter(other, RIGHT)).status).toBe(202)
    expect(await result(other)).toBe('ready')
    w.clock.now += 300_001
    expect((await enter(id, RIGHT)).status).toBe(202)
    expect(await result(id)).toBe('ready')
  })

  test('a Viewer, another organisation and nobody', async () => {
    const id = await upload('Rights.pdf', locked('rate-limits.pdf'), PDF)
    expect((await enter(id, RIGHT, { who: P.viewer })).status).toBe(403)
    expect((await enter(id, RIGHT, { who: P.outsider })).status).toBe(404)
    expect((await w.call(null, 'POST', `${file(id)}/password`, { version: 1, password: RIGHT })).status).toBe(401)
    const long = await enter(id, WRONG[2]!)
    expect([long.status, long.body.error.code]).toEqual([400, 'validation_failed'])
    expect((await enter(id, '')).status).toBe(400)
    expect(await state(id)).toBe('needs_password')
  })

  test('the kill switch: the file still says why it was not read, and takes no password', async () => {
    const id = await upload('Switch.pdf', locked('rate-limits.pdf'), PDF)
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.knowledge_passwords', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    const res = await enter(id, RIGHT, { app: w.app({ deps: { flags } }) })
    await flags.stop()
    expect([res.status, res.body.error.code, res.body.error.details]).toEqual([403, 'feature_disabled', { flag: 'specs.knowledge_passwords' }])
    expect(await state(id)).toBe('needs_password')
  })
})

describe('what asks for the password again', () => {
  test('personal data that somebody has to decide about first', async () => {
    await policy('ask')
    try {
      const id = await upload('Held.docx', locked('letter.docx'), DOCX)
      expect((await enter(id, RIGHT)).status).toBe(202)
      expect(await result(id)).toBe('held')
      const kept = await w.call(P.editor, 'POST', `${file(id)}/personal-data`, { decision: 'store', version: 1, hide: [], leaveOut: [], reason: 'Made-up people' })
      expect([kept.status, kept.body.error]).toEqual([202, undefined])
      await work(id, Date.now() + 60_000)
      expect(await state(id)).toBe('needs_password')
      expect((await enter(id, RIGHT)).status).toBe(202)
      expect(await result(id)).toBe('ready')
      expect(await found('late deliveries')).toContain('Held.docx')
    } finally {
      await policy('allow')
    }
  })

  /** An instance whose converter first waits for `before`, for a whole file and for one it reads page by page (DRD-12). */
  function instance(before: (signal?: AbortSignal) => Promise<void>) {
    const lifecycle = new Lifecycle()
    const slow: KnowledgeExtractor = {
      ...extractor,
      extract: async (bytes, type, o) => {
        await before(o?.signal)
        return extractor.extract(bytes, type, o)
      },
      async *parts(bytes, type, o) {
        await before(o.signal)
        yield* extractor.parts(bytes, type, o)
      },
    }
    return { app: w.app({ deps: { lifecycle, objects: w.deps.objects, knowledgeExtractor: slow } }), stop: () => lifecycle.runHooks(5_000, w.deps.logger) }
  }
  let begun = 0
  const never = (signal?: AbortSignal) =>
    new Promise<void>((_, reject) => {
      begun++
      signal?.addEventListener('abort', () => reject(new Error('stopped')), { once: true })
    })
  /** Resolves when the converter has the file. */
  const reached = async (count: number) => {
    for (let i = 0; i < 100 && begun < count; i++) await Bun.sleep(20)
    expect(begun).toBe(count)
  }

  test('an instance that stops in the middle', async () => {
    const id = await upload('Stopped.pdf', locked('rate-limits.pdf'), PDF)
    const one = instance(never)
    expect((await enter(id, RIGHT, { app: one.app })).status).toBe(202)
    await reached(1)
    expect(await state(id)).toBe('processing')
    await one.stop()
    expect(await state(id)).toBe('needs_password')
    // and it can be entered at another one
    expect((await enter(id, RIGHT)).status).toBe(202)
    expect(await result(id)).toBe('ready')
  })

  test('an instance that is gone: after a quarter of an hour, by the job', async () => {
    const id = await upload('Gone.pdf', locked('rate-limits.pdf'), PDF)
    const one = instance(never)
    expect((await enter(id, RIGHT, { app: one.app })).status).toBe(202)
    await reached(2)
    expect(await work(id, w.clock.now + PASSWORD_WAIT_MS - 1000)).toEqual([])
    expect(await state(id)).toBe('processing')
    expect(await work(id, w.clock.now + PASSWORD_WAIT_MS)).toEqual(['failed'])
    expect(await state(id)).toBe('needs_password')
    await one.stop()
    expect(await state(id)).toBe('needs_password')
  })

  test('a converter that does not answer is asked again, with the password', async () => {
    const id = await upload('Down.pdf', locked('rate-limits.pdf'), PDF)
    let asked = 0
    const flaky = instance(async () => {
      if (++asked === 1) throw new ExtractUnavailable('the converter does not answer')
    })
    expect((await enter(id, RIGHT, { app: flaky.app })).status).toBe(202)
    expect(await result(id)).toBe('ready')
    expect(asked).toBe(2)
  })

  test('a converter that never answers: the last try asks for the password again', async () => {
    const id = await upload('Down again.pdf', locked('rate-limits.pdf'), PDF)
    await w.t.admin`update knowledge_files set status = 'processing', failed_reason = null where id = ${id}`
    const down = createIngestHandler(
      () => ({ objects: w.deps.objects, extractor: { ...extractor, extract: async () => Promise.reject(new ExtractUnavailable('the converter does not answer')) }, config: { fileMaxBytes: 50 * 1024 * 1024, versionsKept: 20, ingestConcurrency: 2 }, enabled: () => true, auditSink: w.deps.auditSink }),
      conversionPlaces(() => 2),
    )
    const run = (attempt: number) => down({ fileId: id, version: 1 }, { orgId: A, db: w.t.db, log: w.deps.logger, signal: new AbortController().signal, attempt, maxAttempts: 3, now: () => new Date(w.clock.now) }, { password: RIGHT })
    await expect(run(1)).rejects.toThrow('does not answer')
    expect([await state(id), await run(3), await state(id)]).toEqual(['processing', 'failed', 'needs_password'])
  })
})

test('the passwords are in no table, no log line and no answer', async () => {
  const words = [RIGHT, 'pw-7731', 'пароль-7731']
  const tables = (await w.t.admin`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`) as Array<{ name: string }>
  expect(tables.map((t) => t.name)).toEqual(expect.arrayContaining(['jobs', 'audit_events', 'knowledge_files', 'knowledge_versions', 'knowledge_chunks']))
  const holding: string[] = []
  for (const { name } of tables) {
    for (const word of words) {
      const [row] = (await w.t.admin.unsafe(`select count(*)::int as n from "${name}" t where t::text ilike '%${word}%'`)) as Array<{ n: number }>
      if (row!.n > 0) holding.push(`${name}: ${word}`)
    }
  }
  expect(holding).toEqual([])
  // the search finds a word that is there
  const [seen] = (await w.t.admin.unsafe(`select count(*)::int as n from audit_events t where t::text ilike '%password_entered%'`)) as Array<{ n: number }>
  expect(seen!.n).toBeGreaterThan(10)
  const logs = JSON.stringify(w.logs())
  expect(logs.length).toBeGreaterThan(1000)
  for (const word of words) expect(logs).not.toContain(word)
})
