/**
 * What the integration tests of signatures share (SGN-11): two organisations, a project with an owner, two editors and a
 * viewer, specs whose policy asks for signatures, and a browser that signs in again when a signature asks for it.
 */
import { expect } from 'bun:test'
import { SigningRequest, SigningResult, SpecApprovals, type SignatureRule, type SpecPhase } from '@nexgile/platform-client'
import { authorize, callback, cookieHeader, me, setCookies } from '../../../../test/helpers/sign-in.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import type { PlatformConfig } from '../../../config.ts'
import { approvalsEnv, startApprovals, type ApprovalsEnv } from '../../approvals.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'

export const RULE: SignatureRule = { meanings: ['Author', 'Reviewer', 'Approver'] }
export const TEXT = '# Requirements\n\n## 1. Pay by card\n\nThe shop takes cards.\n'

export interface Spec {
  id: string
  slug: string
  docs: Record<string, string>
}

export interface SignaturesWorld {
  w: OrgsWorld
  A: string
  P: Record<'owner' | 'ed' | 'kim' | 'viewer' | 'stranger', Person>
  projectId: string
  sctx: SpecsContext
  env: ApprovalsEnv
  /** A spec whose policy asks for signatures; `signature: null` leaves the setting out. */
  aSpec(more?: Record<string, unknown>, signature?: SignatureRule | null): Promise<Spec>
  path(spec: Spec, rest: string): string
  patch(spec: Spec, body: Record<string, unknown>, who?: Person): Promise<Answer>
  approvals(spec: Spec, who?: Person): Promise<SpecApprovals>
  revision(spec: Spec, phase?: SpecPhase): Promise<number>
  start(who: Person, spec: Spec, more?: Record<string, unknown>, phase?: SpecPhase): Promise<Answer>
  /** `start` that has to work. */
  started(who: Person, spec: Spec, more?: Record<string, unknown>, phase?: SpecPhase): Promise<SigningRequest>
  get(who: Person | null, id: string): Promise<Answer>
  sign(who: Person | null, id: string): Promise<Answer>
  /** The name that the identity provider says somebody has: signing in takes it over. */
  names: Map<string, string>
  /** Changes what the identity provider says of the next sign-ins; null: nothing any more. */
  tamper(change: ((claims: Record<string, unknown>) => Record<string, unknown>) | null): void
  /** What the browser does with `signInUrl`, a second later: the page they come back to, and their new session, which `who` has from now on. */
  signInAgain(who: Person, request: Pick<SigningRequest, 'signInUrl'>, app?: WorldApp): Promise<Person & { location: string }>
  /** All of it: the meaning, the sign-in, the signature. */
  signed(who: Person, spec: Spec, more?: Record<string, unknown>, phase?: SpecPhase): Promise<{ request: SigningRequest; result: SigningResult; session: Person }>
  close(): Promise<void>
}

export const errorOf = (a: Answer) => [a.status, a.body.error?.code, a.body.error?.details?.reason].filter((x) => x !== undefined)

export async function signaturesWorld(prefix: string, options: { config?: Partial<PlatformConfig> } = {}): Promise<SignaturesWorld> {
  const w = await orgsWorld(options)
  const c = await twoOrgs(w, prefix)
  const A = c.orgA.id
  const run = Date.now().toString(36)
  const P = { owner: c.members.A.owner, viewer: c.members.A.viewer, stranger: c.members.B.owner } as SignaturesWorld['P']
  for (const k of ['ed', 'kim'] as const) {
    P[k] = await w.signIn(`${prefix}-${k}-${run}@a.test`)
    await addMember(w, A, P[k], 'editor')
  }
  const names = { owner: 'Olivia Owner', ed: 'Ed Editor', kim: 'Kim | “Kimmy” Example', viewer: 'Vic Viewer', stranger: 'Sam Stranger' }
  const called = new Map((Object.keys(names) as (keyof typeof names)[]).map((k) => [P[k].email, names[k]]))
  for (const [email, name] of called) await w.t.admin`update users set display_name = ${name} where primary_email = ${email}`
  const actor = { userId: P.owner.userId, source: 'person' as const }
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const projectId = await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: 'Signed work', key: `S${prefix.toUpperCase()}`.slice(0, 6), description: 'SGN-11', visibility: 'private' })
      await putMember(tx, sctx, actor, project.id, P.ed.userId, 'editor')
      await putMember(tx, sctx, actor, project.id, P.kim.userId, 'editor')
      await putMember(tx, sctx, actor, project.id, P.viewer.userId, 'viewer')
      return project.id
    },
    { userId: P.owner.userId },
  )
  const env = approvalsEnv(w.deps)
  const stop = startApprovals(env)
  let n = 0
  const x: SignaturesWorld = {
    w, A, P, projectId, sctx, env,
    names: called,
    tamper(change) {
      w.oidc.tamperIdTokens((c) => {
        // the tokens are issued on the real clock, whatever the one of these tests says
        const claims = { ...c, name: called.get(String(c.email)) ?? c.name, auth_time: c.iat }
        return change ? change(claims) : claims
      })
    },
    path: (spec, rest) => `/api/v1/orgs/${A}/specs/${spec.id}${rest}`,
    patch: (spec, body, who = P.owner) => w.call(who, 'PATCH', x.path(spec, '/approval-policy'), body),
    async aSpec(more = {}, signature = RULE) {
      const spec = await w.t.db.withOrg(
        A,
        async (tx) => {
          const made = await createSpec(tx, sctx, actor, projectId, { name: `${prefix} spec ${++n}`, type: 'feature', flow: 'requirements-first', markdown: { requirements: TEXT, design: '# Design\n\nA drawing.\n', tasks: '# Tasks\n\n- [ ] 1. Do it\n' } })
          return { id: made.spec.id, slug: made.spec.slug, docs: Object.fromEntries(made.documents.map((d) => [d.kind, d.id])) }
        },
        { userId: P.owner.userId },
      )
      expect(errorOf(await x.patch(spec, { approverRoles: ['owner', 'admin', 'editor'], ...more, ...(signature ? { signature } : {}) }))).toEqual([200])
      return spec
    },
    async approvals(spec, who = P.owner) {
      const res = await w.call(who, 'GET', x.path(spec, '/approvals'))
      expect(errorOf(res)).toEqual([200])
      return SpecApprovals.parse(res.body)
    },
    async revision(spec, phase = 'requirements') {
      return ((await w.t.admin`select revision::int as n from spec_documents where id = ${spec.docs[phase]!}`) as Array<{ n: number }>)[0]!.n
    },
    async start(who, spec, more = {}, phase = 'requirements') {
      return w.call(who, 'POST', x.path(spec, `/phases/${phase}/signing-requests`), { revision: await x.revision(spec, phase), meaning: 'Approver', timeZone: 'Asia/Kolkata', returnTo: `/o/acme/specs/S/s/${spec.slug}/${phase}?tab=1`, ...more })
    },
    async started(who, spec, more, phase) {
      const res = await x.start(who, spec, more, phase)
      expect(errorOf(res)).toEqual([201])
      return SigningRequest.parse(res.body)
    },
    get: (who, id) => w.call(who, 'GET', `/api/v1/orgs/${A}/signing-requests/${id}`),
    sign: (who, id) => w.call(who, 'POST', `/api/v1/orgs/${A}/signing-requests/${id}/sign`),
    async signInAgain(who, request, app = w) {
      w.clock.now += 1_000
      const url = new URL(request.signInUrl, BASE)
      url.searchParams.set('loginHint', who.email)
      const begun = await app.fetch(url.toString(), { redirect: 'manual', headers: { cookie: who.cookie } })
      expect(begun.status).toBe(302)
      const binding = Object.fromEntries(Object.entries(setCookies(begun)).filter(([k]) => k.endsWith('nexgile_signin')))
      const back = await callback(await authorize(begun.headers.get('location')!, BASE), { ...Object.fromEntries([who.cookie.split('=') as [string, string]]), ...binding }, { fetch: app.fetch })
      Object.assign(who, await sessionOf(app, back, who.email))
      return { ...who, location: back.headers.get('location') ?? '' }
    },
    async signed(who, spec, more, phase) {
      const request = await x.started(who, spec, more, phase)
      const session = await x.signInAgain(who, request)
      const res = await x.sign(session, request.id)
      expect(errorOf(res)).toEqual([200])
      return { request, result: SigningResult.parse(res.body), session }
    },
    async close() {
      stop()
      await w.close()
    },
  }
  x.tamper(null)
  return x
}

/** The session that an answer of a sign-in made. */
export async function sessionOf(app: Pick<WorldApp, 'fetch'>, res: Response, email: string): Promise<Person> {
  const [name, token] = Object.entries(setCookies(res)).find(([k, v]) => k.endsWith('nexgile_session') && v !== '') ?? []
  if (!name || !token) throw new Error(`no session: ${res.status} ${res.headers.get('location')}`)
  const cookie = cookieHeader({ [name]: token })
  const who = await me(BASE, cookie, { fetch: app.fetch })
  expect(who.status).toBe(200)
  return { cookie, token, csrfToken: who.body.csrfToken, userId: who.body.user.id, sessionId: who.body.session.id, email }
}
