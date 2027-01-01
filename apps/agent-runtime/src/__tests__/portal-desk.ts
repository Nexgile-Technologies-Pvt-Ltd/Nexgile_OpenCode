/**
 * The example "supplier-portal" (SBX-4) with the made-up portal of the supplier (infra/dev/fake-web/portal.ts): an agent works there with a real
 * browser, which runs as a process of this machine behind the real keeper of the boxes. Its model answers over HTTP and does what a script says; the
 * usual one reads every page of the price list, writes the list as a file, and orders what the input asks for.
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { ownBrowser, type OwnComputers, ownComputers } from '@nexgile/agent-runtime/box/testing'
import type { BrowserPlace } from '@nexgile/agent-runtime/outside-places'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { ACCOUNT, PORTAL, type Portal } from '../../../../infra/dev/fake-web/portal.ts'
import { type FakeWeb, outsideOf, startFakeWeb } from '../../../../infra/dev/fake-web.ts'
import { type FakePlaces, PLACE_KEYS, startFakePlaces } from '../../../../infra/dev/fake-places.ts'
import { buyer } from '../../../../infra/dev/made-up-buyer.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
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

/** `here`: in the own box. `there`: in an account at Browserbase, which is a made-up one (APP-4, #2149). The same has to come out. */
export const WHERE = ['here', 'there'] as const
export type Where = (typeof WHERE)[number]
/** What an area needs to connect such an account on its pages. */
export const TO_CONNECT = ['settings', 'connections']

export class PortalDesk {
  readonly world = new HelpdeskWorld()
  web!: FakeWeb
  /** Where the browsers are, for tests that look at them or stand between them and the program. */
  computers!: Pick<OwnComputers, 'open' | 'act' | 'close' | 'crash' | 'count' | 'stop'>
  /** Those of this machine, behind the real keeper of the boxes. Null: they run at the made-up Browserbase. */
  own: OwnComputers | null = null
  places: FakePlaces | null = null

  static async open(where: Where = 'here'): Promise<PortalDesk> {
    const desk = new PortalDesk()
    desk.world.script = buyer
    desk.web = await startFakeWeb()
    const web = { proxy: desk.web.url, authority: desk.web.authority.certificate }
    if (where === 'here') desk.computers = desk.own = ownComputers(web)
    else desk.places = startFakePlaces({ web: { program: ownBrowser()!, ...web } })
    return desk
  }

  /** An administrator connects the account at Browserbase, and from then on the browsers of the area run there. `here`: there is nothing to do. */
  async connect(program: Program, areaId = 'finance', more: object = {}): Promise<void> {
    const { places } = this
    if (places === null) return
    const admin = await addPerson(program, 'Adam of the browsers', { [areaId]: ['administrator'] })
    const [area, reason] = [`/api/v1/areas/${areaId}`, 'Our own server has no browser.']
    const value = { address: places.browserbaseUrl, key: { named: 'browsers' }, region: 'eu-central-1', atOnce: 20, leavesTheNetwork: true, ...more }
    for (const { status, body } of [
      await call(program, admin, 'POST', `${area}/secrets`, { name: 'browsers', value: PLACE_KEYS.browserbase[0], reason }),
      await call(program, admin, 'PUT', `${area}/settings/outsidePlaces.browserbase`, { value, replaces: null, reason }),
    ]) if (status >= 300) throw new Error(JSON.stringify(body))
    const { outsidePlaces } = program.runtime
    const browserOf = outsidePlaces.browserOf.bind(outsidePlaces)
    const its = () => browserOf(areaId)!.computers
    this.computers = {
      open: (...given) => its().open(...given), act: (...given) => its().act(...given), close: (...given) => its().close(...given),
      count: () => places.browserbase.open.length, crash: () => places.browserbase.open.forEach((one) => one.end()), stop: async () => {},
    }
    outsidePlaces.browserOf = (id): BrowserPlace | null => {
      const at = browserOf(id)
      const { computers } = this
      return at && id === areaId ? { ...at, computers: { isOpen: (one) => at.computers.isOpen(one), open: (...given) => computers.open(...given), act: (...given) => computers.act(...given), close: (...given) => computers.close(...given) } } : at
    }
  }

  get portal(): Portal {
    return this.web.web.portal
  }
  /** Requests that came to an address outside of the list of the connection. */
  get outside(): number {
    return outsideOf(this.web.web.seen, this.web.refused)
  }

  /** The settings with the connection to the portal. `features`: beside the ones that it needs. */
  settings = ({ features = this.places ? TO_CONNECT : [], more = '', test = '' }: { features?: string[]; more?: string; test?: string } = {}) => (text: string): string =>
    this.world.settings(text)
      .replaceAll('features: [chat]', `features: [${['chat', 'computers', 'files', 'web', ...features].join(', ')}]${this.places ? '\n    connectionHosts: [127.0.0.1]' : ''}`)
      .replace('      ledgerly: {', `      portal: { kind: web, settings: { sites: [${PORTAL}, "*.${PORTAL}"], forms: [${PORTAL}], browser: true, sign_ins: { ${PORTAL}: { name: "${ACCOUNT.name}" } }${more} }, secrets: { ${PORTAL}: { env: PORTAL_PASSWORD } }${test} }\n$&`)
      .replace('      finance-lead: { groups: [finance-leads] }\n', '$&      purchasing: { groups: [purchasing] }\n      purchasing-head: { groups: [purchasing-heads] }\n')

  /** The same for a program of its own process. */
  settingsOfProcess = (text: string): string => this.settings()(text).replace('https://sign-in.example.com', `${this.world.origin}/issuer`).replace('https://studio.example.com', 'http://127.0.0.1:1')

  async stop(): Promise<void> {
    await this.computers?.stop()
    await this.places?.close()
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
      await until('a person is asked', async () => (id = (await call(program(), who, 'GET', '/api/v1/areas/finance/inbox')).body.entries.find((one: any) => one.kind === 'approval' && one.run === runId)?.id) !== undefined, 60_000).catch((error: Error) => this.saysWhy(error, runId))
      return (await call(program(), who, 'GET', `/api/v1/areas/finance/approvals/${id}`)).body
    },
    async decide(id: string, who: TestCaller, answer: 'yes' | 'no', reason: string | null = null): Promise<any> {
      return (await call(program(), who, 'POST', `/api/v1/areas/finance/approvals/${id}/decide`, { answer, reason })).body
    },
    async question(runId: string, who: TestCaller): Promise<any> {
      let id: string | undefined
      await until('a question is asked', async () => (id = (await call(program(), who, 'GET', '/api/v1/areas/finance/inbox')).body.entries.find((one: any) => one.kind === 'question' && one.run === runId)?.id) !== undefined, 60_000).catch((error: Error) => this.saysWhy(error, runId))
      return (await call(program(), who, 'GET', `/api/v1/areas/finance/questions/${id}`)).body
    },
    /** What did not happen, with what the run has done last. */
    async saysWhy(error: Error, runId: string): Promise<never> {
      throw new Error(`${error.message} ${JSON.stringify((await this.events(runId)).filter(({ type }) => !/^(?:model|step)\./.test(type)).slice(-6)).slice(0, 3_000)}`)
    },
    post: (runId: string, what: string, body: unknown, who = operator(), headers: Record<string, string> = {}) => call(program(), who, 'POST', `${RUNS}/${runId}/computers/${what}`, body, headers),
    async ended(runId: string, ms = 90_000): Promise<any> {
      let run: any
      await until('the run ends', async () => !['queued', 'running', 'waiting', 'paused'].includes((run = await get(runId)).state), ms).catch((error: Error) => this.saysWhy(error, runId))
      const { output = null, problem } = (await this.events(runId, 'run.finished'))[0] ?? {}
      return { ...run, output, problem }
    },
  }
}
