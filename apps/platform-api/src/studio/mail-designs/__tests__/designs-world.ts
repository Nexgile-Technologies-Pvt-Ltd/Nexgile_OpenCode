/** The designs for emails of an organisation for their tests (STP-3): short ways to each step, on the organisations of the tests of releases. */
import { expect } from 'bun:test'
import type { MailDesign } from '@nexgile/agent-spec/mail-designs'
import { StudioMailDesign, StudioMailDesignList, StudioRuntimeMade } from '@nexgile/platform-client'
import type { z } from 'zod'
import { MemoryEmailProvider } from '../../../notifications/email/providers/memory.ts'
import { addMember, type Answer, type Person } from '../../../../test/helpers/two-orgs.ts'
import { MadeUpRuntime } from '../../runtimes/__tests__/made-up-runtime.ts'
import { releasesWorld, type ReleasesWorld } from '../../releases/__tests__/releases-world.ts'

/** Every place that has to be there, each on a line of its own. */
export const OWN = ['<table width="600">', '<tr><td><h1>{{title}}</h1>{{text}}</td></tr>', '<tr><td>{{facts}}</td></tr>', '<tr><td>{{button}} {{no}}</td></tr>', '<tr><td>{{who}} {{address}}</td></tr>', '</table>'].join('\n')
/** One point, green. */
export const LOGO = { type: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', alt: 'Acme', width: 120 } as const
export const GREEN: MailDesign = { colours: { header: '#14532d', button: '#166534' }, logo: { ...LOGO }, texts: { en: { header: 'Acme', footer: 'Acme Ltd, Example Street 1' }, de: { header: 'Acme', footer: 'Acme GmbH, Musterstraße 1' } } }

export interface DesignsWorld {
  r: ReleasesWorld
  /** The four roles of A, and `bea`, a second Admin. */
  A: Record<'owner' | 'admin' | 'editor' | 'viewer' | 'bea', Person>
  provider: MemoryEmailProvider
  flag(on: boolean): Promise<void>
  call(who: Person | null, method: string, rest?: string, body?: unknown, org?: string): Promise<Answer>
  read<T extends z.ZodType>(schema: T, asked: Promise<Answer>, status?: number): Promise<z.output<T>>
  refused(asked: Promise<Answer>): Promise<[status: number, code: string, reason: unknown]>
  list(who?: Person): Promise<StudioMailDesignList>
  get(id: string, who?: Person): Promise<StudioMailDesign>
  create(name: string, body?: object, who?: Person): Promise<StudioMailDesign>
  save(id: string, design: MailDesign, title?: string, who?: Person): Promise<StudioMailDesign>
  /** A step of the design as it is now. */
  step(id: string, step: string, body?: object, who?: Person): Promise<StudioMailDesign>
  /** A design in use, in its first version. */
  used(name: string, design?: MailDesign): Promise<StudioMailDesign>
  file(id: string, number: number, who?: Person): Promise<{ status: number; name: string | null; bytes: Uint8Array }>
  audits(id: string): Promise<Array<{ action: string; details: Record<string, unknown> }>>
  empty(): Promise<void>
  runtime(name: string, org?: { id: string; who: Person }): Promise<MadeUpRuntime>
}

export async function designsWorld(tag: string): Promise<DesignsWorld> {
  const r = await releasesWorld(tag)
  const { w, c } = r.m
  const bea = await w.signIn(`bea-${tag}-${Date.now().toString(36)}@a.test`)
  await addMember(w, c.orgA.id, bea, 'admin')
  const A = { ...c.members.A, bea }
  const base = (org = c.orgA.id) => `/api/v1/orgs/${org}/studio`
  const provider = w.deps.emailProvider
  if (!(provider instanceof MemoryEmailProvider)) throw new Error('the emails of this test go somewhere')
  const s: DesignsWorld = {
    r, A,
    provider,
    async flag(on) {
      await w.t.admin`delete from feature_flags where key = 'studio.gaps.flw'`
      await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('studio.gaps.flw', ${{ enabled: on, ...(on && { percent: 100 }) }}::jsonb, now(), 'test')`
      await w.deps.flags.refresh()
    },
    call: (who, method, rest = '', body, org) => w.call(who, method, `${base(org)}${rest.startsWith('/mail-design-fronts') ? rest : `/mail-designs${rest}`}`, body),
    async read(schema, asked, status = 200) {
      const answer = await asked
      expect([answer.status, answer.text.slice(0, 900)]).toEqual([status, expect.any(String)])
      return schema.parse(answer.body) as z.output<typeof schema>
    },
    async refused(asked) {
      const { status, body } = await asked
      return [status, body?.error?.code, body?.error?.details?.reason ?? body?.error?.details?.limit ?? body?.error?.details?.[0]?.path ?? null]
    },
    list: (who = A.viewer) => s.read(StudioMailDesignList, s.call(who, 'GET')),
    get: (id, who = A.viewer) => s.read(StudioMailDesign, s.call(who, 'GET', `/${id}`)),
    create: (name, body = {}, who = A.admin) => s.read(StudioMailDesign, s.call(who, 'POST', '', { name, title: `For ${name}`, ...body }), 201),
    async save(id, design, title, who = A.admin) {
      const { revision, info } = await s.get(id)
      return s.read(StudioMailDesign, s.call(who, 'PUT', `/${id}/draft`, { revision, title: title ?? info.title, design }))
    },
    async step(id, step, body = {}, who = A.admin) {
      const { revision } = await s.get(id)
      const lately = step === 'draft/use' || step === 'sign' ? await r.fresh(who) : who
      return s.read(StudioMailDesign, s.call(lately, 'POST', `/${id}/${step}`, { revision, ...body }))
    },
    async used(name, design = GREEN) {
      const { info } = await s.create(name)
      await s.save(info.id, design)
      return s.step(info.id, 'draft/use')
    },
    async file(id, number, who = A.viewer) {
      const answer = await w.fetch(`http://localhost:8080${base()}/mail-designs/${id}/versions/${number}/file`, { headers: { cookie: who.cookie } })
      return { status: answer.status, name: answer.headers.get('content-disposition'), bytes: new Uint8Array(await answer.arrayBuffer()) }
    },
    audits: async (id) => [...(await w.t.admin`select action, details from audit_events where org_id = ${c.orgA.id} and target_id = ${id} order by id`)] as Array<{ action: string; details: Record<string, unknown> }>,
    async empty() {
      await w.t.admin`delete from studio_mail_designs`
      await w.t.admin`delete from studio_mail_fronts`
      await w.t.admin`delete from studio_runtimes`
      provider.clear()
      // a person may change 60 things in a minute
      w.clock.now += 61_000
    },
    async runtime(name, { id, who } = { id: c.orgA.id, who: A.owner }) {
      const made = await w.call(who, 'POST', `${base(id)}/runtimes`, { name })
      expect([made.status, made.text.slice(0, 300)]).toEqual([201, expect.any(String)])
      const program = new MadeUpRuntime(w, w.clock)
      expect((await program.pair(StudioRuntimeMade.parse(made.body).pairing.code, {}, `10.1.0.${Math.floor(Math.random() * 250)}`)).status).toBe(200)
      return program
    },
  }
  await s.flag(true)
  return s
}
