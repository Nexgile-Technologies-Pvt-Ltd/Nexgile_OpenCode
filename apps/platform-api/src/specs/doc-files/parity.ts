/**
 * The list of a parity plan as a Word file or a PDF (RPL-1), made as any other file (`files.ts`): who may ask for it and
 * download it, and what the job writes into the maker's folder (`parity/document.ts` says what stands in it).
 *
 * The words of the old system's rules are in it only for someone who reads that project's documents, both when they ask
 * and when the file is made (`request.oldRules`). A file that holds them can be downloaded only while they still do.
 * A PDF of a large plan is several volumes in a zip (BIG-1), as a PDF of many documents is.
 */
import { join } from 'node:path'
import type { OrgTx } from '@nexgile/db'
import { DOCUMENT_FILE_LIMITS } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { DocFileDocument, DocFileJob } from '../../doc-files/content.ts'
import { DETECT_MAX_CHARS } from '@nexgile/spec-model/text-language'
import type { SpecsCheck } from '../authz.ts'
import { parityDocument, parityVolumes, type ParityVolume } from '../parity/document.ts'
import { allItems, itemsJson, planJson, viewerOf, type Viewer } from '../parity/reads.ts'
import { syncPlan, type PlanRow } from '../parity/sync.ts'
import { liveProject, textLimit, type Collected, type CollectEnv, type ParityRequest } from './collect.ts'
import { fileWords, languageTag, type Translate } from './words.ts'

/** Characters of JSON in one PDF of a plan: some 700 MB for its maker (0.27 MB for each 1,000 of them, and 230 MB for itself). */
export const VOLUME_CHARS = 1_600_000

/** The plan with its items up to date, and what the person may see of it: 404 when it is gone or not theirs to read. */
export async function parityScope(tx: OrgTx, env: Pick<CollectEnv, 'check' | 'now'>, userId: string, projectId: string, of: ParityRequest['of']): Promise<{ plan: PlanRow; viewer: Viewer }> {
  await env.check(tx, { userId, source: 'person' }, 'document.read', { projectId })
  const plan = await syncPlan(tx, projectId, of.parityPlanId, new Date(env.now()))
  if (!plan) throw new ApiError('not_found')
  return { plan, viewer: await viewerOf(tx, plan, { userId }, true) }
}

/** Whether `userId` may still have a file of this plan that was made for `request`. */
export async function checkParityDownload(tx: OrgTx, env: { check: SpecsCheck; now: () => number }, userId: string, projectId: string, request: ParityRequest): Promise<void> {
  const { viewer } = await parityScope(tx, env, userId, projectId, request.of)
  if (request.oldRules && !viewer.old) throw new ApiError('not_found')
}

/** Fills `folder` for `maker.ts` with the plan as it is now. */
export async function collectParityFile(env: CollectEnv, orgId: string, userId: string, projectId: string, request: ParityRequest, folder: string, t: Translate): Promise<Collected> {
  const { project, plan, items } = await env.db.withOrg(
    orgId,
    async (tx) => {
      const { plan: row, viewer } = await parityScope(tx, env, userId, projectId, request.of)
      const seen = { ...viewer, old: viewer.old && request.oldRules === true }
      return { project: await liveProject(tx, projectId), plan: await planJson(tx, row, seen), items: await itemsJson(tx, row, seen, await allItems(tx, row)) }
    },
    { userId, name: 'specs.document_files.collect_parity' },
  )
  const dates = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: request.timeZone })
  const numbers = new Intl.NumberFormat('en-GB')
  const whole = parityDocument(plan, items, { t, day: (iso) => dates.format(new Date(iso)) }, (n) => numbers.format(n))
  const volumes = request.format === 'pdf' ? parityVolumes(whole, VOLUME_CHARS) : []
  const files = (volumes.length > 1 ? volumes.map((v) => v.json) : [whole]).map((json) => {
    const content: DocFileDocument = { text: { json }, changes: null, comments: [], pictures: {}, links: {}, videos: [] }
    return JSON.stringify(content)
  })
  if (files.reduce((n, json) => n + Buffer.byteLength(json), 0) > DOCUMENT_FILE_LIMITS.textBytes) throw textLimit()

  let sample = ''
  for (const i of items) {
    for (const e of [i.old, ...i.new]) if (e && sample.length < DETECT_MAX_CHARS) sample += `${e.text ?? e.name}\n`
    if (sample.length >= DETECT_MAX_CHARS) break
  }
  const date = dates.format(new Date(env.now()))
  const jobOf = (volume: ParityVolume | null, number: number): DocFileJob => ({
    format: request.format,
    head: {
      title: plan.name,
      subtitles: [project.name, ...(volume ? [t('specs.docFiles.file.volume', { number, all: volumes.length, first: volume.first, last: volume.last })] : []), [t('specs.parity.plan'), date].join(' · ')],
      version: '',
      state: '',
      project: project.name,
      date,
      label: null,
      language: languageTag(sample),
      words: fileWords(t),
      appendices: [],
    },
    items: [{ id: plan.id, group: null, title: plan.name, kind: 'product', revision: plan.version, line: null, file: 'document-1.json' }],
    template: null,
  })
  const name = `${project.key.toLowerCase()}-parity`
  const inside = files.length > 1 ? files.map((_, i) => `volume-${i + 1}`) : null
  for (const [i, json] of files.entries()) {
    const own = inside ? join(folder, inside[i]!) : folder
    await Promise.all([Bun.write(join(own, 'document-1.json'), json), Bun.write(join(own, 'job.json'), JSON.stringify(jobOf(inside ? volumes[i]! : null, i + 1)))])
  }
  return { name, documents: 1, picturesLeftOut: 0, ...(inside ? { volumes: inside } : {}) }
}
