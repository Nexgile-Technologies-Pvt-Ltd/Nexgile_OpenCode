/**
 * The plan for a switch-over, or a run of it, as a Word file or a PDF (RPL-5), made as any other file (`files.ts`), so that
 * it is at hand in the night itself also when Nexgile cannot be reached (`cutover/record.ts` says what stands in it).
 */
import { join } from 'node:path'
import type { OrgTx } from '@nexgile/db'
import { DOCUMENT_FILE_LIMITS } from '@nexgile/platform-client'
import { N } from '@nexgile/spec-editor'
import { ApiError } from '../../http/errors.ts'
import type { DocFileDocument, DocFileJob } from '../../doc-files/content.ts'
import { DETECT_MAX_CHARS } from '@nexgile/spec-model/text-language'
import type { SpecsCheck } from '../authz.ts'
import { planJson } from '../cutover/plans.ts'
import { planDocument, runDocument } from '../cutover/record.ts'
import { runJson } from '../cutover/runs.ts'
import { readPlan, readRun, type PlanRow, type RunRow } from '../cutover/store.ts'
import { liveProject, textLimit, type Collected, type CollectEnv, type CutoverRequest } from './collect.ts'
import { fileWords, languageTag, type Translate } from './words.ts'

/** The plan, and the run when one is asked for: 404 when it is gone or not theirs to read. */
export async function cutoverScope(tx: OrgTx, env: { check: SpecsCheck }, userId: string, projectId: string, of: CutoverRequest['of']): Promise<{ plan: PlanRow; run: RunRow | null }> {
  await env.check(tx, { userId, source: 'person' }, 'document.read', { projectId })
  const plan = await readPlan(tx, projectId, of.cutoverPlanId)
  const run = of.runId === undefined ? null : await readRun(tx, projectId, of.cutoverPlanId, of.runId)
  if (!plan || (of.runId !== undefined && !run)) throw new ApiError('not_found')
  return { plan, run }
}

/** Fills `folder` for `maker.ts` with the plan, or the run, as it is now. */
export async function collectCutoverFile(env: CollectEnv, orgId: string, userId: string, projectId: string, request: CutoverRequest, folder: string, t: Translate): Promise<Collected> {
  const now = new Date(env.now())
  const { project, plan, run } = await env.db.withOrg(
    orgId,
    async (tx) => {
      const { plan: row, run: of } = await cutoverScope(tx, env, userId, projectId, request.of)
      return {
        project: await liveProject(tx, projectId),
        plan: await planJson(tx, row, { enabled: true, mayEdit: false }),
        run: of ? await runJson(tx, of, { userId, enabled: true, mayRun: false }, now) : null,
      }
    },
    { userId, name: 'specs.document_files.collect_cutover' },
  )
  const { name: title, steps, timeZone } = run ? run.plan : plan
  const content: DocFileDocument = {
    text: { json: run ? { type: N.doc, content: runDocument(run, t) } : planDocument(plan, t) },
    changes: null,
    comments: [],
    pictures: {},
    links: {},
    videos: [],
  }
  const json = JSON.stringify(content)
  if (Buffer.byteLength(json) > DOCUMENT_FILE_LIMITS.textBytes) throw textLimit()
  await Bun.write(join(folder, 'document-1.json'), json)

  const sample = steps.map((s) => [s.name, s.check, s.undo].filter(Boolean).join('\n')).join('\n').slice(0, DETECT_MAX_CHARS)
  // the file says when it was made, to the minute: a plan is printed more than once before the night. In the time zone of the
  // plan, as every other time in it: `timeZone` of the request is where its reader is.
  const date = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone }).format(now)
  const what = t(run ? (run.kind === 'real' ? 'specs.cutover.run.real' : 'specs.cutover.run.rehearsal') : 'specs.cutover.file.plan')
  const job: DocFileJob = {
    format: request.format,
    head: {
      title,
      subtitles: [project.name, [what, date].join(' \u00b7 ')],
      version: '',
      state: '',
      project: project.name,
      date,
      label: null,
      language: languageTag(sample),
      words: fileWords(t),
      appendices: [],
    },
    items: [{ id: plan.id, group: null, title, kind: 'product', revision: plan.version, line: null, file: 'document-1.json' }],
    template: null,
  }
  await Bun.write(join(folder, 'job.json'), JSON.stringify(job))
  return { name: `${project.key.toLowerCase()}-switch-over`, documents: 1, picturesLeftOut: 0 }
}
