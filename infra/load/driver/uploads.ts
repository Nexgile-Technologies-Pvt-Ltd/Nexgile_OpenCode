/**
 * File uploads as the web app makes them (OPS-08's L9): an attachment of a work item (SPC-17), the one upload path a
 * person uses most. `specs.attachments.create` signs a PUT to the storage service (PLT-17's `createUpload`), the
 * driver PUTs 1 MB to it, `objects.complete` hands the object to `storage.verify`, and the driver reads the object
 * until it is `ready` (PLT-17) and then the attachment until its inspection made it `ready` (what the person sees).
 *
 * The targets: a spec project `LOADF` in each organisation (made once) and, per run, work items enough for the
 * uploads (20 attachments a work item, SPC-17's limit), deleted with their attachments at the end.
 */
import { createHash, randomBytes } from 'node:crypto'
import { call, callOk, type Session } from '../../tests/isolation/helpers/http.ts'
import type { IsolationTarget } from '../../tests/isolation/helpers/target.ts'
import type { OrgRef } from './local.ts'

export const UPLOAD_PROJECT_KEY = 'LOADF'
/** SPC-17's attachments per work item. */
export const ATTACHMENTS_PER_ITEM = 20

export interface UploadTarget {
  org: OrgRef
  projectId: string
  /** Work item keys made for this run, each taking up to `ATTACHMENTS_PER_ITEM`. */
  items: string[]
}

type Page<T> = { items: T[]; nextCursor: string | null }

/** The organisation's `LOADF` project (made when missing) and `items` new work items in it. */
export async function ensureUploadTarget(target: IsolationTarget, org: OrgRef, items: number, runLabel: string): Promise<UploadTarget> {
  const base = `/api/v1/orgs/${org.id}`
  const projects = await callOk<Page<{ id: string; key: string }>>(target, org.owner, 'GET', `${base}/spec-projects?limit=100`)
  let project = projects.items.find((p) => p.key === UPLOAD_PROJECT_KEY)
  if (!project) project = await callOk<{ id: string; key: string }>(target, org.owner, 'POST', `${base}/spec-projects`, { name: 'Load test uploads', key: UPLOAD_PROJECT_KEY, visibility: 'organisation' }, 201)
  const keys: string[] = []
  for (let i = 0; i < items; i++) {
    const item = await callOk<{ key: string }>(target, org.owner, 'POST', `${base}/spec-projects/${project.id}/work-items`, { title: `Load uploads ${runLabel} #${i + 1}` }, 201)
    keys.push(item.key)
  }
  return { org, projectId: project.id, items: keys }
}

/** Deletes the run's attachments, then its work items. Answers what could not be deleted. */
export async function cleanUploadTarget(target: IsolationTarget, t: UploadTarget, attachmentIds: readonly string[]): Promise<string[]> {
  const problems: string[] = []
  const base = `/api/v1/orgs/${t.org.id}`
  for (const id of attachmentIds) {
    const a = await call(target, t.org.owner, 'DELETE', `${base}/attachments/${id}`)
    if (a.status >= 300 && a.status !== 404) problems.push(`attachment ${id}: ${a.status}`)
  }
  for (const key of t.items) {
    const a = await call(target, t.org.owner, 'DELETE', `${base}/work-items/${key}`)
    if (a.status >= 300 && a.status !== 404) problems.push(`work item ${key}: ${a.status} ${a.text.slice(0, 120)}`)
  }
  return problems
}

export interface UploadOutcome {
  ok: boolean
  attachmentId: string | null
  bytes: number
  /** create → signed PUT → complete answered. */
  uploadMs: number
  /** From `objects.complete` answering to the object `ready`. */
  readyMs: number | null
  /** From `objects.complete` answering to the attachment `ready` (inspected). */
  attachmentReadyMs: number | null
  step?: string
  error?: string
}

/** 1 MB of random text (`text/plain`, which the inspection takes as it is). */
export function uploadBody(bytes = 1_000_000): Uint8Array {
  const raw = randomBytes(Math.ceil((bytes * 3) / 4)).toString('base64').slice(0, bytes)
  return new TextEncoder().encode(raw)
}

/** One upload as `who` to work item `itemKey`; polls every `pollMs` until ready or `timeoutMs`. Never throws. */
export async function uploadOnce(target: IsolationTarget, t: UploadTarget, who: Session, itemKey: string, body: Uint8Array, opts: { pollMs?: number; timeoutMs?: number } = {}): Promise<UploadOutcome> {
  const pollMs = opts.pollMs ?? 200
  const timeoutMs = opts.timeoutMs ?? 60_000
  const base = `/api/v1/orgs/${t.org.id}`
  const t0 = performance.now()
  const fail = (step: string, error: string, attachmentId: string | null = null): UploadOutcome => ({ ok: false, attachmentId, bytes: body.byteLength, uploadMs: performance.now() - t0, readyMs: null, attachmentReadyMs: null, step, error: error.slice(0, 200) })
  const item = await call(target, who, 'GET', `${base}/work-items/${itemKey}`)
  const itemId = (item.json as { id?: string } | null)?.id
  if (!itemId) return fail('item', `${item.status}`)
  const sha256 = createHash('sha256').update(body).digest('hex')
  const created = await call(target, who, 'POST', `${base}/spec-projects/${t.projectId}/attachments`, { targetType: 'work_item', targetId: itemId, name: `load-${Date.now()}.txt`, contentType: 'text/plain', sizeBytes: body.byteLength, sha256 })
  if (created.status !== 201) return fail('create', `${created.status} ${created.text}`)
  const c = created.json as { attachment: { id: string }; upload: { url: string; method: 'PUT'; headers: Record<string, string> }; objectId: string }
  try {
    const put = await fetch(c.upload.url, { method: 'PUT', headers: c.upload.headers, body, signal: AbortSignal.timeout(60_000) })
    if (!put.ok) return fail('put', `${put.status} ${(await put.text()).slice(0, 150)}`, c.attachment.id)
  } catch (error) {
    return fail('put', error instanceof Error ? error.message : String(error), c.attachment.id)
  }
  const done = await call(target, who, 'POST', `${base}/objects/${c.objectId}/complete`)
  if (done.status !== 200) return fail('complete', `${done.status} ${done.text}`, c.attachment.id)
  const completed = performance.now()
  const uploadMs = completed - t0
  let readyMs: number | null = (done.json as { object?: { state?: string } })?.object?.state === 'ready' ? 0 : null
  while (readyMs === null) {
    if (performance.now() - completed > timeoutMs) return { ...fail('ready', `the object is not ready ${timeoutMs / 1000} s after complete`, c.attachment.id), uploadMs }
    await Bun.sleep(pollMs)
    const o = await call(target, who, 'GET', `${base}/objects/${c.objectId}`)
    const state = (o.json as { state?: string } | null)?.state
    if (state === 'ready') readyMs = performance.now() - completed
    else if (state && !['pending', 'verifying'].includes(state)) return { ...fail('ready', `object ${state}`, c.attachment.id), uploadMs }
  }
  for (;;) {
    const a = await call(target, who, 'GET', `${base}/attachments/${c.attachment.id}/info`)
    const status = (a.json as { status?: string } | null)?.status
    if (status === 'ready') return { ok: true, attachmentId: c.attachment.id, bytes: body.byteLength, uploadMs, readyMs, attachmentReadyMs: performance.now() - completed }
    if (status && status !== 'uploading') return { ...fail('inspect', `attachment ${status}`, c.attachment.id), uploadMs, readyMs }
    if (performance.now() - completed > timeoutMs) return { ...fail('inspect', `the attachment is not ready ${timeoutMs / 1000} s after complete`, c.attachment.id), uploadMs, readyMs }
    await Bun.sleep(pollMs)
  }
}

/** `storage.usage` of the organisation: its stored counter less the sum of the counted objects by class. */
export async function usageDiff(target: IsolationTarget, org: OrgRef, countingClasses: readonly string[]): Promise<{ stored: number; counted: number; diff: number }> {
  const u = await callOk<{ bytes: number; byClass: Array<{ class: string; bytes: number }> }>(target, org.owner, 'GET', `/api/v1/orgs/${org.id}/storage/usage`)
  const counted = u.byClass.filter((c) => countingClasses.includes(c.class)).reduce((sum, c) => sum + c.bytes, 0)
  return { stored: u.bytes, counted, diff: u.bytes - counted }
}
