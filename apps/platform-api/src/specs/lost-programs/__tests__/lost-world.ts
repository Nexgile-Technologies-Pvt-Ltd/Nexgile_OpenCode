/** DBR-10 (#1021): what the integration tests of programs without source share: an organisation with people of each role, projects, and the routes, whose answers are checked against their schemas. */
import { LostProgram, SPECS_LOST_PROGRAM_ROUTES, type AddProgramScreenBody, type ProgramScreenJson } from '@nexgile/platform-client'
import { createHash } from 'node:crypto'
import { addMember, BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { createAttachmentMetrics, inspectAttachmentJob } from '../../attachments.ts'
import { startCollab, type CollabService } from '../../collab/index.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { startSuggestions, suggestionsEnv } from '../../suggestions.ts'

export let w: OrgsWorld
export let c: TwoOrgContext
export let A = ''
/** The same database with programs without source turned off. */
export let off: WorldApp
export let sctx: SpecsContext
let collab: CollabService
let stop: () => void
export const P = {} as Record<'owner' | 'admin' | 'editor' | 'editor2' | 'commenter' | 'viewer' | 'stranger' | 'outsider', Person>

export async function openWorld(name: string): Promise<void> {
  w = await orgsWorld()
  c = await twoOrgs(w, name)
  A = c.orgA.id
  Object.assign(P, { owner: c.members.A.owner, admin: c.members.A.admin, outsider: c.members.B.owner })
  for (const who of ['editor', 'editor2', 'commenter', 'viewer', 'stranger'] as const) {
    P[who] = await w.signIn(`${name}-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  collab = await startCollab({ db: w.t.db, config: w.config.specsCollab, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now, webSockets: new WebSocketRouteRegistry() })
  stop = startSuggestions(suggestionsEnv(w.deps))
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.lost_programs', { enabled: false }]])), logger: w.deps.logger })
  await flags.start()
  off = w.app({ deps: { flags } })
}

/** Closes it, and checks that none of `secrets` is in a log line, an audit entry, the activity, a notification or a job. */
export async function closeWorld(secrets: readonly string[]): Promise<string[]> {
  stop?.()
  const kept = ((await w.t.admin`
    select details::text as t from audit_events where org_id = ${A} union all select data::text from spec_activity where org_id = ${A}
    union all select payload::text from notifications union all select payload::text from jobs`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const logs = [...w.lines, ...off.lines].join('\n')
  await collab?.close()
  await w?.close()
  return secrets.filter((s) => kept.includes(s) || logs.includes(s))
}

/** The audit entries of one program, in the order in which they were written. */
export const auditOf = async (programId: string) =>
  (await w.t.admin`select action, actor_type as "actorType", details from audit_events where org_id = ${A} and action like 'specs.lost_program.%' and details ->> 'program_id' = ${programId} order by occurred_at, id`) as Array<{ action: string; actorType: string; details: Record<string, unknown> }>

const person = (who: Person) => ({ userId: who.userId, source: 'person' as const })
let keys = 0
/** A private project with an editor (two of them), a commenter and a viewer; `stranger` is a member of the organisation only. */
export async function aProject(name = 'Old shop'): Promise<{ id: string; key: string }> {
  const n = keys++
  const key = `L${String.fromCharCode(65 + (n % 26))}${String.fromCharCode(65 + Math.floor(n / 26))}`
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const p = await createProject(tx, sctx, person(P.owner), { name: `${name} ${key}`, key, description: 'DBR-10', visibility: 'private' })
      for (const [who, role] of [['editor', 'editor'], ['editor2', 'editor'], ['commenter', 'commenter'], ['viewer', 'viewer']] as const) await putMember(tx, sctx, person(P.owner), p.id, P[who].userId, role)
      return { id: p.id, key }
    },
    { userId: P.owner.userId },
  )
}

// ── the routes ──────────────────────────────────────────────────────────────

type RouteName = keyof typeof SPECS_LOST_PROGRAM_ROUTES extends `specs.lostPrograms.${infer N}` ? N : never
export interface At {
  projectId: string
  programId?: string
  screenId?: string
  tryId?: string
  noteId?: string
  orgId?: string
}
export async function call(who: Person | null, name: RouteName, at: At, body?: unknown, via: WorldApp = w, headers?: Record<string, string>): Promise<Answer> {
  const r = SPECS_LOST_PROGRAM_ROUTES[`specs.lostPrograms.${name}`]
  const path = r.path.replace(/:(\w+)/g, (_, k: string) => (k === 'orgId' ? (at.orgId ?? A) : (at as unknown as Record<string, string>)[k]!))
  const a = await via.call(who, r.method, path, body, headers)
  if (a.status < 300 && a.status !== 204) (r.response as { parse(v: unknown): unknown }).parse(a.body)
  return a
}
export function good<T = LostProgram>(a: Answer, status = 200): T {
  if (a.status !== status) throw new Error(`answered ${a.status} in place of ${status}: ${a.text.slice(0, 700)}`)
  return a.body as T
}
export const errorOf = (a: Answer): [number, string | undefined, unknown] => {
  const d = a.body?.error?.details
  return [a.status, a.body?.error?.code, d?.reason ?? d?.limit ?? d?.flag ?? d?.[0]?.path ?? d?.host]
}

export const TEST_ADDRESS = 'https://invoices.acme.test/'
/** A program at a test system, unless `over` says otherwise. */
export const aProgram = async (projectId: string, over: Record<string, unknown> = {}, who = P.editor): Promise<LostProgram> =>
  good(await call(who, 'create', { projectId }, { name: `Invoices ${crypto.randomUUID().slice(0, 8)}`, about: 'Prints the invoices.', testAddress: TEST_ADDRESS, isTest: true, ...over }), 201)
export const get = async (projectId: string, programId: string, who = P.viewer): Promise<LostProgram> => good(await call(who, 'get', { projectId, programId }))

export const field = (name: string, kind = 'text', more: Record<string, unknown> = {}) => ({ name, kind, maxLength: null, options: [], ...more })
export const screenBody = (name: string, more: Record<string, unknown> = {}) => ({ name, place: null, fields: [], buttons: [], messages: [], ...more }) as AddProgramScreenBody
export async function addScreen(at: { projectId: string; programId: string }, name: string, more: Record<string, unknown> = {}, who = P.editor): Promise<ProgramScreenJson> {
  const { screenId, program } = good<{ screenId: string; program: LostProgram }>(await call(who, 'addScreen', at, screenBody(name, more)), 201)
  return program.screens.find((s) => s.id === screenId)!
}
export const screenOf = (program: LostProgram, name: string) => program.screens.find((s) => s.name === name)!

// ── pictures ────────────────────────────────────────────────────────────────

export const orgPath = (rest: string, orgId = A) => `/api/v1/orgs/${orgId}${rest}`
export const uploadStart = (who: Person | null, projectId: string, screenId: string, f: { name: string; type: string; body: Uint8Array }, via: WorldApp = w) =>
  via.call(who, 'POST', orgPath(`/spec-projects/${projectId}/attachments`), { targetType: 'program_screen', targetId: screenId, name: f.name, contentType: f.type, sizeBytes: f.body.length, sha256: createHash('sha256').update(f.body).digest('hex') })
/** The whole upload with its inspection, as the browser and the job do it; answers the attachment's id. */
export async function upload(who: Person, projectId: string, screenId: string, f: { name: string; type: string; body: Uint8Array }): Promise<string> {
  const made = good<{ attachment: { id: string }; objectId: string; upload: { url: string; headers: Record<string, string> } }>(await uploadStart(who, projectId, screenId, f), 201)
  const put = await (new URL(made.upload.url).origin === new URL(BASE).origin ? w.fetch(made.upload.url, { method: 'PUT', headers: made.upload.headers, body: f.body } as never) : fetch(made.upload.url, { method: 'PUT', headers: made.upload.headers, body: f.body as never }))
  if (put.status !== 200) throw new Error(`the storage answered ${put.status}`)
  good(await w.call(who, 'POST', orgPath(`/objects/${made.objectId}/complete`)))
  await w.deps.objects.verify(A, made.objectId)
  await inspectAttachmentJob({ db: w.t.db, objects: w.deps.objects, auditSink: w.deps.auditSink, metrics: createAttachmentMetrics(w.deps.metrics.registry) }, w.deps.logger, A, made.attachment.id)
  return made.attachment.id
}
