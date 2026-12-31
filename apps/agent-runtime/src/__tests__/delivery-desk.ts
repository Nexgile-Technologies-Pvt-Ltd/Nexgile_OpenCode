/**
 * The example "data-delivery" (TOL-4): an agent repairs a delivery of files on a workbench, and another one counts them on its own. Their commands run as
 * processes of this machine behind the real keeper of the boxes, their model answers over HTTP and does what a script says, and the mirror of the packages
 * is made up.
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { type OwnBenches, ownBenches } from '@nexgile/agent-runtime/box/testing'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { dataTeam, filesOfDelivery, isCounter, zipOf } from '../../../../infra/dev/made-up-data-clerk.ts'
import type { Program } from '../program.ts'
import { call, type TestCaller } from './callers.ts'
import { type Heard, HelpdeskWorld, type Says } from './helpdesk.ts'
import { installedRelease } from './installed-release.ts'
import { until } from './test-runs.ts'

export { hasOwnBenches } from '@nexgile/agent-runtime/box/testing'
const PACKAGE = resolve(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/data-delivery')
export const deliveryFiles = (): Map<string, Uint8Array> => new Map([...new Bun.Glob('**/*').scanSync(PACKAGE)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(PACKAGE, file)))]))
/** The package with some of its words changed, in each file where they stand. */
export function deliveryFilesWith(...changes: ReadonlyArray<readonly [from: string, to: string]>): Map<string, Uint8Array> {
  const files = deliveryFiles()
  for (const [from] of changes) if (![...files.values()].some((bytes) => new TextDecoder().decode(bytes).includes(from))) throw new Error(`The package has nothing like ${from}`)
  for (const path of files.keys()) files.set(path, new TextEncoder().encode(changes.reduce((text, [from, to]) => text.replaceAll(from, to), new TextDecoder().decode(files.get(path)))))
  return files
}

export const MIRROR = 'https://pypi.example.test'

/** Only `curl -k` believes it. */
function ownCertificate(): { key: string; cert: string } {
  const { stdout } = Bun.spawnSync(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '30', '-subj', '/CN=files.example.test', '-keyout', '-', '-out', '-'], { stderr: 'ignore' })
  const text = stdout.toString()
  return { key: /-----BEGIN PRIVATE KEY-----[^]*?-----END PRIVATE KEY-----/.exec(text)![0], cert: /-----BEGIN CERTIFICATE-----[^]*?-----END CERTIFICATE-----/.exec(text)![0] }
}

export class DeliveryDesk {
  readonly world = new HelpdeskWorld()
  benches!: OwnBenches
  /** What was asked of the mirror. */
  readonly asked: string[] = []
  /** What the mirror has, by its path. */
  readonly mirror = new Map<string, string>()
  isMirrorAway = false
  /** Another server that a workbench may ask. Null: it has nothing at this address. */
  beyond: (url: string, init: RequestInit) => Promise<Response> | null = () => null
  /** The sign-ins that the mirror saw. */
  readonly logins = new Set<string | null>()
  /** The one site outside that commands may reach, when a package names it: what was sent to it. A real one speaks on port 443. */
  readonly sent: string[] = []
  readonly #site = Bun.serve({
    hostname: '127.0.0.1', port: 0, tls: ownCertificate(),
    fetch: async (request) => {
      this.sent.push(`${request.method} ${new URL(request.url).pathname} ${await request.text()}`)
      return new Response('taken\n')
    },
  })
  readonly site = `https://files.example.test:${this.#site.port}`

  static open(): DeliveryDesk {
    const desk = new DeliveryDesk()
    desk.world.script = (heard) => dataTeam(heard) as Says
    desk.benches = ownBenches({
      fetch: async (url, init) => {
        const other = desk.beyond(url, init as RequestInit)
        if (other) return await other
        const { pathname } = new URL(url)
        desk.asked.push(pathname)
        desk.logins.add(new Headers(init?.headers).get('authorization'))
        if (desk.isMirrorAway) throw new TypeError('fetch failed')
        const has = desk.mirror.get(pathname)
        return has === undefined ? new Response('nothing', { status: 404 }) : new Response(has, { headers: { 'content-type': pathname.endsWith('/') ? 'application/vnd.pypi.simple.v1+json' : 'application/octet-stream' } })
      },
      sites: { inside: ['files.example.test'], ports: [443, desk.#site.port!], resolve: async (host) => [host === 'files.example.test' ? '127.0.0.1' : '203.0.113.7'] },
    })
    return desk
  }

  /** What the clerk does. The other agent counts as always. */
  clerk(script: (heard: Heard) => Says | Promise<Says>): void {
    this.world.script = async (heard) => (isCounter(heard) ? (dataTeam(heard) as Says) : await script(heard))
  }

  /** The settings with the connection for the commands. `features`: beside the ones that it needs. */
  settings = ({ features = ['sealed_box', 'workbench'], connection = `{ sites: [files.example.test], programs: true, packages: { pypi: { address: "${MIRROR}" } } }` }: { features?: string[]; connection?: string } = {}) => (text: string): string =>
    this.world.settings(text)
      .replaceAll('features: [chat]', `features: [${['chat', 'files', 'web', ...features].join(', ')}]`)
      .replace('      ledgerly: {', `      computers: { kind: web, settings: ${connection} }\n      ledgerly: {`)
      .replace('      finance-lead: { groups: [finance-leads] }\n', '$&      data-team: { groups: [data-team] }\n      data-head: { groups: [data-heads] }\n')

  /** The same for a program of its own process. */
  settingsOfProcess = (text: string): string => this.settings()(text).replace('https://sign-in.example.com', `${this.world.origin}/issuer`).replace('https://studio.example.com', 'http://127.0.0.1:1')

  async stop(): Promise<void> {
    await this.benches?.stop()
    await this.#site.stop(true)
    await this.world.stop()
  }
}

/** Installs and activates the package. */
export async function deliveryIn(program: Program, files = deliveryFiles(), areaId = 'finance'): Promise<string> {
  const releaseId = await installedRelease(program, { files, models: { main: 'made-up' } }, areaId)
  const result = await program.runtime.releases.activate({ areaId, releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (result.kind === 'refused') throw new Error(result.message)
  return releaseId
}

export const uses = (tool: string, input: JsonObject = {}): Says => ({ tool, input })
export const shell = (command: string, more: JsonObject = {}): Says => uses('run', { command, ...more })
/** The clerk does these things one after the other, whatever comes back, and then says that `files` files were there. */
export const walk = (archive: string, ...steps: Array<Says | ((heard: Heard) => Says | Promise<Says>)>) => (heard: Heard): Says | Promise<Says> => {
  const next = steps[heard.answers.length] ?? JSON.stringify({ files: 3, repaired: 0, table: archive, script: archive })
  return typeof next === 'function' ? next(heard) : next
}

const AREA = '/api/v1/areas/finance'
/** What a person does with such runs, through HTTP. */
export function deliveriesWith(program: () => Program, operator: () => TestCaller) {
  const get = async (path: string, who = operator()): Promise<any> => (await call(program(), who, 'GET', `${AREA}/runs/${path}`)).body
  const inbox = async (kind: string, runId: string, who: TestCaller): Promise<string | undefined> =>
    (await call(program(), who, 'GET', `${AREA}/inbox`)).body.entries.find((one: any) => one.kind === kind && one.run === runId)?.id
  return {
    async give(name = 'delivery.zip', bytes = zipOf(filesOfDelivery()), who = operator()): Promise<string> {
      const { status, body } = await call(program(), who, 'POST', `${AREA}/files?name=${encodeURIComponent(name)}`, new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }))
      if (status >= 300) throw new Error(JSON.stringify(body))
      return body.id ?? body.file?.id
    },
    async start(input: JsonObject, who = operator()): Promise<string> {
      const { status, body } = await call(program(), who, 'POST', `${AREA}/workflows/check-delivery/runs`, { input })
      if (status >= 300) throw new Error(JSON.stringify(body))
      return body.runId
    },
    get,
    async events(runId: string, type?: string): Promise<any[]> {
      const { events } = await get(`${runId}/events?limit=500`)
      return events.map(({ event, actor }: { event: { type: string }; actor: { kind: string; id?: string } }) => ({ ...event, actor })).filter((event: { type: string }) => type === undefined || event.type === type)
    },
    async bench(runId: string, who = operator(), step = 'repair'): Promise<any> {
      return (await get(`${runId}/workbenches`, who)).workbenches?.find((one: any) => one.step === step)
    },
    async acts(runId: string, step = 'repair', who = operator()): Promise<any[]> {
      return (await get(`${runId}/workbenches/acts?step=${encodeURIComponent(step)}`, who)).acts
    },
    async approval(runId: string, who: TestCaller): Promise<any> {
      let id: string | undefined
      await until('a person is asked', async () => (id = await inbox('approval', runId, who)) !== undefined, 60_000)
      return (await call(program(), who, 'GET', `${AREA}/approvals/${id}`)).body
    },
    decide: async (id: string, who: TestCaller, answer: 'yes' | 'no', reason: string | null = null): Promise<any> => (await call(program(), who, 'POST', `${AREA}/approvals/${id}/decide`, { answer, reason })).body,
    post: (runId: string, what: string, body: unknown, who = operator(), headers: Record<string, string> = {}) => call(program(), who, 'POST', `${AREA}/runs/${runId}/workbenches/${what}`, body, headers),
    async file(path: string, who = operator()): Promise<{ status: number; text: string; headers: Headers }> {
      const answer = await fetch(`${program().url}${AREA}/${path}`, { headers: who.headers })
      return { status: answer.status, text: await answer.text(), headers: answer.headers }
    },
    async ended(runId: string, ms = 60_000): Promise<any> {
      let run: any
      await until('the run ends', async () => !['queued', 'running', 'waiting', 'paused'].includes((run = await get(runId)).state), ms)
      const { output = null, problem } = (await this.events(runId, 'run.finished'))[0] ?? {}
      return { ...run, output, problem }
    },
  }
}
