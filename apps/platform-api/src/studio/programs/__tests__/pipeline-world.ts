/** A build server with the token of A's editor, beside projects that can be released and a made-up Runtime (OPN-1). */
import { expect } from 'bun:test'
import type { StudioLinkOrder } from '@nexgile/agent-spec/studio-link'
import { STUDIO_SCOPES, StudioPackageMistakes, StudioReleaseProgress, StudioSent, StudioTestRunWithReport, type StudioFileInput } from '@nexgile/platform-client'
import { callWith, mintToken, type MintedToken } from '../../../../test/helpers/api-tokens.ts'
import { packageForm } from '../../../../test/helpers/package-form.ts'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import { closePackageReading } from '../../reading/index.ts'
import { releasesWorld, reportOf, type ReleasesWorld, type ReportOptions } from '../../releases/__tests__/releases-world.ts'
import { MadeUpRuntime } from '../../runtimes/__tests__/made-up-runtime.ts'

export type Token = Pick<MintedToken, 'headers'>
export type Tests = Extract<StudioLinkOrder, { do: 'tests' }>
type What = ReadonlyArray<StudioFileInput> | Uint8Array

export interface PipelineWorld {
  r: ReleasesWorld
  A: Record<'owner' | 'admin' | 'editor' | 'viewer', Person>
  /** The token `build-server` of A's editor, with every right of Studio. */
  build: MintedToken
  token(who: Person, scopes?: readonly string[], options?: Parameters<typeof mintToken>[4]): Promise<MintedToken>
  call(token: Token, method: string, rest: string, body?: unknown, headers?: Record<string, string>): Promise<Answer>
  /** Sends a package, whatever the answer is. */
  sending(id: string, what: What, fields?: Record<string, string>, headers?: Record<string, string>, token?: Token): Promise<Answer>
  /** Sends one that has to be taken. */
  send(id: string, what: What, fields?: Record<string, string>, headers?: Record<string, string>, token?: Token): Promise<StudioSent>
  mistakes(asked: Promise<Answer>): Promise<StudioPackageMistakes>
  /** The files of the newest version, notes too, by path. */
  files(id: string): Promise<Record<string, string>>
  version(id: string): Promise<number>
  runtime(name: string, takes?: string[]): Promise<MadeUpRuntime>
  /** The order of the tests that this Runtime takes now. */
  taken(runtime: MadeUpRuntime): Promise<Tests>
  /** The Runtime ran them, and sends the report. */
  answer(runtime: MadeUpRuntime, order: Tests, id: string, options?: ReportOptions): Promise<void>
  tests(id: string, run: string, wait?: number, token?: Token): Promise<StudioTestRunWithReport>
  progress(id: string, release: string, query?: string, token?: Token): Promise<StudioReleaseProgress>
  close(): Promise<void>
}

export async function pipelineWorld(tag: string): Promise<PipelineWorld> {
  const r = await releasesWorld(tag)
  const { w, c } = r.m
  const A = c.members.A
  const token: PipelineWorld['token'] = (who, scopes = STUDIO_SCOPES, options = {}) => mintToken(w, c.orgA.id, who, scopes, options)
  const build = await token(A.editor, STUDIO_SCOPES, { name: 'build-server' })
  const ok = (answer: Answer, status: number) => {
    expect([answer.status, answer.text.slice(0, 900)]).toEqual([status, expect.any(String)])
    return answer.body as unknown
  }
  const world: PipelineWorld = {
    r, A, build, token,
    call: (by, method, rest, body, headers) => callWith(w, by, method, `/api/v1/orgs/${c.orgA.id}/studio${rest}`, body, headers),
    sending: (id, what, fields = {}, headers = {}, by = build) => world.call(by, 'POST', `/projects/${id}/package`, packageForm(what, fields), headers),
    send: async (...args) => StudioSent.parse(ok(await world.sending(...args), 201)),
    async mistakes(asked) {
      const { error } = ok(await asked, 400) as { error: { code: string; details: unknown } }
      expect(error.code).toBe('validation_failed')
      return StudioPackageMistakes.parse(error.details)
    },
    async files(id) {
      const rows = await w.t.admin`select path, content from studio_files where project_id = ${id} and to_version is null`
      return Object.fromEntries(rows.map(({ path, content }: { path: string; content: string }) => [path, content]))
    },
    version: async (id) => ((ok(await w.call(A.viewer, 'GET', `/api/v1/orgs/${c.orgA.id}/studio/projects/${id}`), 200)) as { version: number }).version,
    async runtime(name, takes = ['releases', 'tests']) {
      const made = await w.call(A.owner, 'POST', `/api/v1/orgs/${c.orgA.id}/studio/runtimes`, { name })
      const program = new MadeUpRuntime(w, w.clock)
      program.takes = takes
      expect((await program.pair(made.body.pairing.code)).status).toBe(200)
      await program.news()
      return program
    },
    async taken(runtime) {
      const { orders } = await runtime.news()
      expect(orders.map(({ do: what }) => what)).toEqual(['tests'])
      return orders[0] as Tests
    },
    async answer(runtime, order, id, options = {}) {
      const report = await reportOf((await r.files(id)).files, { at: new Date(w.clock.now), locked: (order.locked ?? []) as never, ...options })
      expect((await runtime.answer(order.id, { result: { report: new TextDecoder().decode(report) } })).status).toBe(200)
    },
    tests: async (id, run, wait = 0, by = build) => StudioTestRunWithReport.parse(ok(await world.call(by, 'GET', `/projects/${id}/test-runs/${run}?wait=${wait}`), 200)),
    progress: async (id, release, query = '', by = build) => StudioReleaseProgress.parse(ok(await world.call(by, 'GET', `/projects/${id}/releases/${release}/progress${query}`), 200)),
    async close() {
      closePackageReading()
      await w.deps.studioLink.close()
      await w.close()
    },
  }
  return world
}
