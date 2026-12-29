/**
 * The example "supplier-portal" (SBX-4) with the made-up portal of the supplier (infra/dev/fake-web/portal.ts): an agent works there with a real
 * browser, which runs as a process of this machine behind the real keeper of the boxes. Its model answers over HTTP and does what a script says; the
 * usual one reads every page of the price list, writes the list as a file, and orders what the input asks for.
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { ownBrowser, type OwnComputers, ownComputers } from '@nexgile/agent-runtime/box/testing'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { ACCOUNT, PORTAL, type Portal } from '../../../../infra/dev/fake-web/portal.ts'
import { type FakeWeb, outsideOf, startFakeWeb } from '../../../../infra/dev/fake-web.ts'
import { buyer } from '../../../../infra/dev/made-up-buyer.ts'
import type { Program } from '../program.ts'
import { call, type TestCaller } from './callers.ts'
import { HelpdeskWorld } from './helpdesk.ts'
import { installedRelease } from './installed-release.ts'
import { until } from './test-runs.ts'

export { at, buyer, listOf, orderIn, pagesOf, pricesIn, uses } from '../../../../infra/dev/made-up-buyer.ts'
export const hasBrowser = ownBrowser() !== null
const PACKAGE = resolve(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/supplier-portal')
export const portalFiles = (): Map<string, Uint8Array> => new Map([...new Bun.Glob('**/*').scanSync(PACKAGE)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(PACKAGE, file)))]))
/** The package with some of its words changed, in each file where they stand. */
export function portalFilesWith(...changes: ReadonlyArray<readonly [from: string | RegExp, to: string]>): Map<string, Uint8Array> {
  const files = portalFiles()
  for (const path of files.keys()) files.set(path, new TextEncoder().encode(changes.reduce((text, [from, to]) => text.replace(from, to), new TextDecoder().decode(files.get(path)))))
  for (const [from] of changes) if (![...portalFiles().values()].some((bytes) => new TextDecoder().decode(bytes).split(from).length > 1)) throw new Error(`The package has nothing like ${String(from)}`)
  return files
}

export class PortalDesk {
  readonly world = new HelpdeskWorld()
  web!: FakeWeb
  computers!: OwnComputers

  static async open(): Promise<PortalDesk> {
    const desk = new PortalDesk()
    desk.world.script = buyer
    desk.web = await startFakeWeb()
    desk.computers = ownComputers({ proxy: desk.web.url, authority: desk.web.authority.certificate })
    return desk
  }

  get portal(): Portal {
    return this.web.web.portal
  }
  /** Requests that came to an address outside of the list of the connection. */
  get outside(): number {
    return outsideOf(this.web.web.seen, this.web.refused)
  }

  /** The settings with the connection to the portal. `features`: beside the ones that it needs. */
  settings = ({ features = [], more = '', test = '' }: { features?: string[]; more?: string; test?: string } = {}) => (text: string): string =>
    this.world.settings(text)
      .replaceAll('features: [chat]', `features: [${['chat', 'computers', 'files', 'web', ...features].join(', ')}]`)
      .replace('      ledgerly: {', `      portal: { kind: web, settings: { sites: [${PORTAL}, "*.${PORTAL}"], forms: [${PORTAL}], browser: true, sign_ins: { ${PORTAL}: { name: "${ACCOUNT.name}" } }${more} }, secrets: { ${PORTAL}: { env: PORTAL_PASSWORD } }${test} }\n$&`)
      .replace('      finance-lead: { groups: [finance-leads] }\n', '$&      purchasing: { groups: [purchasing] }\n      purchasing-head: { groups: [purchasing-heads] }\n')

  /** The same for a program of its own process. */
  settingsOfProcess = (text: string): string => this.settings()(text).replace('https://sign-in.example.com', `${this.world.origin}/issuer`).replace('https://studio.example.com', 'http://127.0.0.1:1')

  async stop(): Promise<void> {
    await this.computers?.stop()
    await Promise.all([this.world.stop(), this.web?.close()])
  }
}

/** Installs and activates the package. */
export async function portalIn(program: Program, files = portalFiles(), areaId = 'finance'): Promise<string> {
  const releaseId = await installedRelease(program, { files, models: { main: 'made-up' } }, areaId)
  const result = await program.runtime.releases.activate({ areaId, releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (result.kind === 'refused') throw new Error(result.message)
  return releaseId
}

/** What a person does with such runs, through HTTP. */
export function runsWith(program: () => Program, operator: () => TestCaller) {
  const RUNS = '/api/v1/areas/finance/runs'
  const get = async (path: string, who = operator()) => (await call(program(), who, 'GET', `${RUNS}/${path}`)).body
  return {
    async start(input: JsonObject, who = operator()): Promise<string> {
      const { status, body } = await call(program(), who, 'POST', '/api/v1/areas/finance/workflows/prices/runs', { input })
      if (status >= 300) throw new Error(JSON.stringify(body))
      return body.runId
    },
    get,
    async events(runId: string, type?: string): Promise<any[]> {
      const { events } = await get(`${runId}/events?limit=500`)
      return events.map(({ event }: { event: { type: string } }) => event).filter((event: { type: string }) => type === undefined || event.type === type)
    },
    async computer(runId: string, who = operator()): Promise<any> {
      return (await get(`${runId}/computers`, who)).computers?.[0]
    },
    /** The one approval of the run that is open, as this person reads it. */
    async approval(runId: string, who: TestCaller): Promise<any> {
      let id: string | undefined
      await until('a person is asked', async () => (id = (await call(program(), who, 'GET', '/api/v1/areas/finance/inbox')).body.entries.find((one: any) => one.kind === 'approval' && one.run === runId)?.id) !== undefined, 60_000)
      return (await call(program(), who, 'GET', `/api/v1/areas/finance/approvals/${id}`)).body
    },
    async decide(id: string, who: TestCaller, answer: 'yes' | 'no', reason: string | null = null): Promise<any> {
      return (await call(program(), who, 'POST', `/api/v1/areas/finance/approvals/${id}/decide`, { answer, reason })).body
    },
    async question(runId: string, who: TestCaller): Promise<any> {
      let id: string | undefined
      await until('a question is asked', async () => (id = (await call(program(), who, 'GET', '/api/v1/areas/finance/inbox')).body.entries.find((one: any) => one.kind === 'question' && one.run === runId)?.id) !== undefined, 60_000)
      return (await call(program(), who, 'GET', `/api/v1/areas/finance/questions/${id}`)).body
    },
    post: (runId: string, what: string, body: unknown, who = operator(), headers: Record<string, string> = {}) => call(program(), who, 'POST', `${RUNS}/${runId}/computers/${what}`, body, headers),
    async ended(runId: string, ms = 90_000): Promise<any> {
      let run: any
      await until('the run ends', async () => !['queued', 'running', 'waiting', 'paused'].includes((run = await get(runId)).state), ms)
      const { output = null, problem } = (await this.events(runId, 'run.finished'))[0] ?? {}
      return { ...run, output, problem }
    },
  }
}
