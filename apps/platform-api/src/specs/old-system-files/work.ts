/**
 * OLD-7: the job that makes the files of a publication (docs/specs/publish-old-system.md).
 *
 * It reads the old system once with the rights that the person has then (`collect.ts`), gives the content its number, has the forms written
 * in processes of their own, and stores all files with the row in one transaction: there is never a part of a publication. When the process
 * ends in the middle the job runs again from the beginning. What a person has to change (nothing left of the choice, a text that looks like
 * a password) fails at once and says so; anything else is tried three times.
 *
 * One runs at a time in a process. One that finds no place queues itself again.
 */
import { join } from 'node:path'
import { asReader, type Db, type JobQueue, type OrgTx } from '@nexgile/db'
import { OLD_SYSTEM_FILE_LIMITS, OLD_SYSTEM_FORMS, type OldSystemForm, type OldSystemPublicationFailure } from '@nexgile/platform-client'
import { zipSync, type Zippable } from 'fflate'
import type { DocFileMade } from '../../doc-files/content.ts'
import { inMakerFolder, MakerFailed, runMaker, type RunMakerOptions } from '../../doc-files/run-maker.ts'
import { ApiError } from '../../http/errors.ts'
import type { JobContext } from '../../jobs/registry.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import type { SpecsEventContext } from '../activity.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { secretsOfDocument } from '../design-docs/document-secrets.ts'
import { addTemplate } from '../doc-files/files.ts'
import { translator } from '../doc-files/words.ts'
import { readSystem } from '../old-system/store.ts'
import { changesSince, checkOf, countChanges, snapshotOf } from './compare.ts'
import { collect, holdsOf, type Collected, type Parts } from './collect.ts'
import { saidPublished } from './events.ts'
import type { Content, OldSystemData } from './form.ts'
import { FORM_FILES } from './object-classes.ts'
import { MAKE_ATTEMPTS, MAKE_JOB } from './service.ts'
import { dropOldest, lockPublications, madeFirst, namesInFiles, publicationBefore, takePublication, writeFailed, writeReady, type FileRow, type PublicationRow, type StoredChanges } from './store.ts'
import { slugOf, STILL } from './words.ts'
import type { WriteJob, Written } from './writer.ts'

const L = OLD_SYSTEM_FILE_LIMITS
const PLACES = 1
const WAIT_MS = 2_000

export interface OldSystemFilesEnv {
  db: Db
  now: () => number
  objects: Pick<ObjectsService, 'read' | 'putFromServer' | 'delete'>
  events: SpecsEventContext
  notifier: SpecsNotifier
  enabled: (who: { orgId: string; userId?: string }) => boolean
  parts: (who: { orgId: string; userId: string }) => Omit<Parts, 'names'>
  /** Tests only. */
  maker?: RunMakerOptions
}

class NotMade extends Error {
  constructor(
    readonly failure: OldSystemPublicationFailure,
    readonly ruleId: string | null = null,
  ) {
    super(`not published: ${failure}`)
    this.name = 'NotMade'
  }
}

let making = 0

export async function makePublication(env: OldSystemFilesEnv, orgId: string, publicationId: string, job: Pick<JobContext, 'attempt' | 'maxAttempts' | 'signal' | 'log'> & { queue: Pick<JobQueue, 'enqueue'> }): Promise<void> {
  if (making >= PLACES) {
    await job.queue.enqueue({ kind: MAKE_JOB, orgId, payload: { orgId, publicationId }, maxAttempts: MAKE_ATTEMPTS, runAt: new Date(env.now() + WAIT_MS) })
    return
  }
  making++
  try {
    const row = await env.db.withOrg(orgId, (tx) => takePublication(tx, publicationId), { name: 'specs.old_system_files.take' })
    // gone meanwhile with its system, or made by an earlier run of the job
    if (!row) return
    const started = env.now()
    try {
      const { requestedBy } = row
      if (requestedBy === null) throw new NotMade('gone')
      if (!env.enabled({ orgId, userId: requestedBy })) throw new NotMade('failed')
      await asReader({ userId: requestedBy, areas: true }, () => make(env, orgId, { ...row, requestedBy }, job.signal))
      job.log.info('An old system is published', { event: 'specs.old_system_files.made', publication_id: publicationId, ms: env.now() - started })
    } catch (err) {
      // another process has the job by now, and says what comes of it
      if (job.signal.aborted) throw err
      const why = failureOf(err)
      const isLast = why !== null || job.attempt >= job.maxAttempts
      job.log.warn('An old system was not published', { event: 'specs.old_system_files.failed', publication_id: publicationId, failure: why?.failure ?? 'failed', error_name: err instanceof Error ? err.name : typeof err, last: isLast })
      if (!isLast) throw err
      await env.db.withOrg(
        orgId,
        async (tx) => {
          if (await writeFailed(tx, row.id, why?.failure ?? 'failed', why?.ruleId ?? null, new Date(env.now()))) await tell(env, tx, row, 'failed')
        },
        { name: 'specs.old_system_files.failed' },
      )
    }
  } finally {
    making--
  }
}

/** Null: it may pass when it is tried again. */
function failureOf(err: unknown): { failure: OldSystemPublicationFailure; ruleId: string | null } | null {
  if (err instanceof NotMade) return { failure: err.failure, ruleId: err.ruleId }
  if (err instanceof MakerFailed) return err.reason === 'no_font' ? { failure: 'no_font', ruleId: null } : err.reason === 'failed' ? null : { failure: 'too_large', ruleId: null }
  if (err instanceof ApiError && (err.code === 'payload_too_large' || err.code === 'limit_reached')) return { failure: 'too_large', ruleId: null }
  return null
}

/** A rule, a reason or a quote that looks like it holds a password or a key: nothing with one leaves the application. */
function refuseSecrets({ rules, differences, sample }: Content): void {
  const texts = [
    ...rules.map((r) => ({ id: r.id, text: [r.heading, r.text, r.reason, r.handbook?.quote, r.askedBy?.name, r.askedBy?.title, ...r.otherwise.map((o) => o.right), ...r.codeToday.flatMap((c) => [c.does, c.right, ...c.work.map((w) => w.title)])].filter((s) => s).join('\n') })),
    // a rule as it was when it was graded, and what is right in the words of an expert
    ...(sample?.grades ?? []).map((g) => ({ id: g.rule, text: [g.text, ...g.answers.map((a) => a.right)].filter((s) => s).join('\n') })),
    ...differences.map((d) => ({ id: d.rule, text: [d.title, d.today.text, d.decision?.reason, ...d.handbook.map((h) => h.quote)].filter((s) => s).join('\n') })),
  ]
  // all of them at once: one that has something is looked for only then
  if (secretsOfDocument(texts.map((x) => x.text).join('\n\n')).length === 0) return
  const found = texts.find((x) => secretsOfDocument(x.text).length > 0)
  if (found) throw new NotMade('secret', found.id)
}

type Row = PublicationRow & { requestedBy: string }

const projectKey = async (tx: OrgTx, projectId: string): Promise<string> =>
  (await tx.named('specs.old_system_files.project')<{ key: string }>`select key from spec_projects where org_id = ${tx.orgId} and id = ${projectId}`)[0]!.key

async function read(env: OldSystemFilesEnv, tx: OrgTx, row: Row): Promise<{ collected: Collected; data: OldSystemData; documentIds: string[] }> {
  const at = new Date(env.now())
  const project = await findLiveProject(tx, row.projectId)
  const system = project && (await readSystem(tx, row.systemId, { projectId: row.projectId }))
  if (!project || !system || !(await allowedSpecsActions(tx, { userId: row.requestedBy }, project)).allowed.includes('document.read')) throw new NotMade('gone')
  const key = await projectKey(tx, row.projectId)
  const t = translator()
  const parts: Parts = { ...env.parts({ orgId: tx.orgId, userId: row.requestedBy }), names: await namesInFiles(tx, system.id) }
  const collected = await collect(tx, system, key, { rules: row.rules, areas: row.areas }, parts, { expert: (number) => t('specs.oldSystemFiles.file.expert', { number }) }, at)
  if (!collected) throw new NotMade('gone')
  const { content } = collected
  if (content.rules.length === 0 && content.differences.length === 0) throw new NotMade('empty')
  if (content.rules.length > L.rules) throw new NotMade('too_large')
  refuseSecrets(content)
  const check = checkOf(content)
  const { format, version, ...rest } = content
  const madeAt = (await madeFirst(tx, system.id, check)) ?? at
  // grades name areas that may not be among the chosen ones, but only of the project's own documents, which are open to every reader of them
  const documentIds = [...new Set([...content.areas.map((a) => a.id), ...content.rules.map((r) => r.area)])].toSorted()
  return { collected, data: { format, version, check, madeAt: madeAt.toISOString(), ...rest }, documentIds }
}

async function make(env: OldSystemFilesEnv, orgId: string, row: Row, signal: AbortSignal): Promise<void> {
  const { collected, data, documentIds } = await env.db.withOrg(orgId, (tx) => read(env, tx, row), { userId: row.requestedBy, name: 'specs.old_system_files.read' })
  await inMakerFolder(async (folder) => {
    const paths = await write(env, orgId, folder, data, row.forms, signal)
    const name = fileName(data)
    const stored: Array<Omit<FileRow, 'publicationId'>> = []
    try {
      for (const form of row.forms) {
        const { path, ending, contentType } = paths[form]!
        const file = Bun.file(path)
        const id = Bun.randomUUIDv7()
        const object = await env.objects.putFromServer({ orgId, class: 'old_system_file', fileName: `${name}.${ending}`, contentType, body: file.stream(), createdBy: row.requestedBy, ownerRef: `old_system_publication_file:${id}` })
        stored.push({ id, form, objectId: object.id, name: `${name}.${ending}`, bytes: file.size, sha256: await sha256Of(path) })
      }
      signal.throwIfAborted()
      await env.db.withOrg(orgId, (tx) => finish(env, tx, row, collected, data, documentIds, stored), { userId: row.requestedBy, name: 'specs.old_system_files.ready' })
    } catch (err) {
      // none of it is a file of a publication: the next try stores its own
      await env.db.withOrg(orgId, async (tx) => void (await Promise.all(stored.map((f) => env.objects.delete(tx, orgId, f.objectId)))), { name: 'specs.old_system_files.undo' })
      throw err
    }
  })
}

async function sha256Of(path: string): Promise<string> {
  const hash = new Bun.CryptoHasher('sha256')
  for await (const chunk of Bun.file(path).stream()) hash.update(chunk)
  return hash.digest('hex')
}

/** "policy-administration-2026-12-28": from when the content is, so that two of one content have one name. */
function fileName({ system, madeAt }: OldSystemData): string {
  return `${slugOf(system.name) || system.project.toLowerCase()}-${madeAt.slice(0, 10)}`
}

type Paths = Partial<Record<OldSystemForm, { path: string; ending: string; contentType: string }>>

async function write(env: OldSystemFilesEnv, orgId: string, folder: string, data: OldSystemData, forms: readonly OldSystemForm[], signal: AbortSignal): Promise<Paths> {
  const own = (form: OldSystemForm, file: string) => ({ path: join(folder, file), ...FORM_FILES[form] })
  await Bun.write(join(folder, 'data.json'), JSON.stringify(data, null, 1))
  const paths: Paths = { json: own('json', 'data.json'), excel: own('excel', 'excel'), pages: own('pages', 'pages') }
  if (!forms.some((f) => f !== 'json')) return paths
  await Bun.write(join(folder, 'forms.json'), JSON.stringify({ forms: [...forms] } satisfies WriteJob))
  const answer = await runMaker<Written>(folder, 'old_system', { ...env.maker, signal })
  if (!('ok' in answer)) throw new MakerFailed('failed')
  const { volumes } = answer.ok
  if (volumes === 0) return paths
  for (let i = 1; i <= volumes; i++) {
    const volume = join(folder, `pdf-${i}`)
    await addTemplate(env, orgId, volume)
    const made = await runMaker<DocFileMade>(volume, 'make', { ...env.maker, signal })
    if (!('ok' in made)) throw new MakerFailed(made.refused === 'no_font' ? 'no_font' : 'failed')
  }
  if (volumes === 1) return { ...paths, pdf: own('pdf', join('pdf-1', 'out')) }
  // more rules than one file holds: volumes in a zip, which say so on their first page
  const zip: Zippable = {}
  for (let i = 1; i <= volumes; i++) zip[`${fileName(data)}-${String(i).padStart(String(volumes).length, '0')}.pdf`] = [await Bun.file(join(folder, `pdf-${i}`, 'out')).bytes(), { level: 0, mtime: STILL }]
  await Bun.write(join(folder, 'zip', 'pdf'), zipSync(zip))
  return { ...paths, pdf: { path: join(folder, 'zip', 'pdf'), ending: 'pdf.zip', contentType: FORM_FILES.pages.contentType } }
}

async function finish(env: OldSystemFilesEnv, tx: OrgTx, row: Row, { content, states, fileIds, isWhole }: Collected, data: OldSystemData, documentIds: string[], files: ReadonlyArray<Omit<FileRow, 'publicationId'>>): Promise<void> {
  await lockPublications(tx, row.systemId)
  const before = await publicationBefore(tx, row, isWhole)
  const snapshot = snapshotOf(states)
  let changes: StoredChanges | null = null
  if (before?.snapshot) {
    const all = changesSince(before.snapshot, snapshot)
    // each kind has its first ones: a thousand new rules do not hide the three that are gone
    const each = Math.floor(L.changes / 4)
    const first = Object.values(Object.groupBy(all, (c) => c.change)).flatMap((of) => of.slice(0, each))
    changes = { since: before.createdAt.toISOString(), counts: countChanges(all), first }
  }
  const at = new Date(env.now())
  const holds = holdsOf(content)
  const isThere = await writeReady(tx, row, { isWhole, documentIds, fileIds, check: data.check, madeAt: new Date(data.madeAt), holds, changes, snapshot }, files, before?.id ?? null, at)
  // deleted meanwhile, with the system or the project
  if (!isThere) return void (await Promise.all(files.map((f) => env.objects.delete(tx, tx.orgId, f.objectId))))
  for (const objectId of await dropOldest(tx, row.systemId, L.publications)) await env.objects.delete(tx, tx.orgId, objectId)
  await saidPublished(tx, env.events, { ...row, forms: OLD_SYSTEM_FORMS.filter((f) => row.forms.includes(f)), hasAreas: row.areas !== null }, { rules: holds.rules, confirmed: holds.confirmed, leftOut: holds.hidden, named: content.people === 'named', bytes: files.reduce((n, f) => n + f.bytes, 0) })
  await tell(env, tx, row, 'ready')
}

/** The person has long left the page. */
async function tell(env: OldSystemFilesEnv, tx: OrgTx, row: PublicationRow, what: 'ready' | 'failed'): Promise<void> {
  if (row.requestedBy === null) return
  await env.notifier.notify(tx, {
    type: `specs.old_system_files.${what}`,
    orgId: tx.orgId,
    recipients: [row.requestedBy],
    payload: { projectId: row.projectId, projectKey: await projectKey(tx, row.projectId), systemId: row.systemId, publicationId: row.id, number: row.number },
    dedupeKey: `old_system_files:${row.id}`,
  })
}

/** Takes the files away whose time is over; the publication stays, with its numbers. */
export async function sweepPublicationFiles(db: Db, objects: Pick<ObjectsService, 'delete'>, nowMs: number, batch = 500): Promise<number> {
  const at = new Date(nowMs)
  let deleted = 0
  for (;;) {
    const orgs = await db.system('retention.sweep', (tx) => tx.named('specs.old_system_files.due')<{ orgId: string }>`select distinct org_id as "orgId" from old_system_publication_files where expires_at <= ${at} limit ${batch}`, { name: 'specs.old_system_files.due' })
    for (const { orgId } of orgs) {
      deleted += await db.withOrg(
        orgId,
        async (tx) => {
          const gone = await tx.named('specs.old_system_files.sweep')<{ objectId: string }>`delete from old_system_publication_files where org_id = ${orgId} and expires_at <= ${at} returning object_id as "objectId"`
          for (const { objectId } of gone) await objects.delete(tx, orgId, objectId)
          return gone.length
        },
        { name: 'specs.old_system_files.sweep' },
      )
    }
    if (orgs.length < batch) return deleted
  }
}
