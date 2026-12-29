/**
 * The example "contract-changes" in the real program (FIL-5): contracts in a made-up SharePoint that people open with their own accounts, tickets in a
 * made-up ServiceNow, an archive that takes files over SFTP, and the people of a legal desk.
 */
import { exampleFiles } from '@nexgile/agent-runtime/releases/testing'
import { openConnections } from '@nexgile/agent-runtime/store/testing'
import { type Company, openCompany } from '@nexgile/agent-runtime/testing'
import { DEV_ENTRA, type FakeApps, startFakeApps } from '../../../../infra/dev/fake-apps.ts'
import { DEV_SERVICELY, type FakeBusiness, startFakeBusiness, type World } from '../../../../infra/dev/fake-business.ts'
import { DEV_SFTP, type FakeSftp, startFakeSftp } from '../../../../infra/dev/fake-sftp.ts'
import { type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { killAll, type OwnProcess, startProcess } from './own-process.ts'
import { PROXY_LOGIN } from './made-up-microsoft.ts'
import { createInstallation, quietSignInService, type TestInstallation, withFeatures } from './test-program.ts'

export const AREA = '/api/v1/areas/finance'
export const SITE = 'https://fabrikam.sharepoint.com/sites/finance'
const LOGIN = `https://login.microsoftonline.com/${DEV_ENTRA.tenantId}/oauth2/v2.0`
export const ticket = (n: number): string => `INC${String(10_000 + n).padStart(7, '0')}`
/** What must stand in no answer, no log and no table. */
export const HIDDEN = { sharepoint: DEV_ENTRA.connections.clientSecret, tickets: DEV_SERVICELY.users['svc.agents'].password, archive: DEV_SFTP.clerk.password }

export interface FileThere { name: string; sha256: string; size: number; by?: string }

export class ChangesDesk {
  t!: TestInstallation
  program!: Program
  /** May write in the folder with their own account. */
  mia!: TestCaller
  /** Reads there and may not write. */
  victor!: TestCaller
  /** Says yes to what goes to a ticket. */
  lena!: TestCaller
  /** An operator, who decides about what the checks have found. */
  olga!: TestCaller
  /** Of another area. */
  sven!: TestCaller
  /** What the program asked of SharePoint, in its order. */
  readonly asked: string[] = []
  /** A test loses a request on its way to SharePoint, or its answer. */
  onTheWay: (asked: { method: string; path: string }, send: () => Promise<Response>) => Promise<Response> = (_, send) => send()

  /** More than one copy of the program, each a process of its own. Empty: the one program of this process answers. */
  copies: OwnProcess[] = []
  private settings = ''
  private readonly door: ReturnType<typeof Bun.serve>

  private constructor(private readonly company: Company, readonly apps: FakeApps, readonly business: FakeBusiness, readonly world: World, readonly sftp: FakeSftp, readonly model: ScriptedModelServer) {
    this.door = Bun.serve({ port: 0, hostname: '127.0.0.1', tls: company.server, fetch: (request) => this.answer(request) })
    company.leadTo(this.door.port!)
  }

  /** `area`: more lines of the area. `tickets`: how many open ones there are, INC0010001 and on, in place of the ones that ServiceNow begins with. */
  static async open({ features = ['files'], area = '', tickets }: { features?: Parameters<typeof withFeatures>; area?: string; tickets?: number } = {}): Promise<ChangesDesk> {
    const names = ['graph.microsoft.com', 'login.microsoftonline.com', 'fabrikam.sharepoint.com']
    const [company, apps, business, sftp] = await Promise.all([openCompany({ names, login: PROXY_LOGIN }), startFakeApps({ port: 0 }), startFakeBusiness({ port: 0 }), startFakeSftp({ port: 0 })])
    const desk = new ChangesDesk(company!, apps, business, business.openWorld(tickets === undefined ? {} : { servicely: { incident: Array.from({ length: tickets }, (_, n) => ({ number: ticket(n + 1), state: '2' })) } }), sftp, startScriptedModel())
    desk.model.script = () => ({ says: { changes: ['The price rises from 10 to 12 EUR.'] } })
    sftp.folder(`${DEV_SFTP.home}/archive`)
    desk.t = await createInstallation((text) => (desk.settings = withFeatures(...features)(text)
      .replace('https://tools.example.com/agents', 'http://localhost:9/agents')
      .replace('    roles:\n', `${area}    connectionHosts: [127.0.0.1]\n${desk.connections}    roles:\n`)
      .concat(`models:\n  exchangeRates: { EUR: "1.10" }\n  connections: { own: { kind: openai-compatible, address: "${desk.model.url}", key: none } }\n  areas: { finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } } }\nnetwork: { proxy: "${desk.company.address}", proxyLogin: { env: PROXY_LOGIN }, noProxy: [127.0.0.1], certificates: [${desk.company.dir}/ca.pem] }\n`)))
    Object.assign(desk.t.env, { PROXY_LOGIN, SHAREPOINT_CLIENT: HIDDEN.sharepoint, TICKETS: HIDDEN.tickets, ARCHIVE: HIDDEN.archive })
    // the proxy is a setting of the whole process, and a test file has one of its own
    Object.assign(process.env, desk.t.env)
    desk.program = await desk.t.start({ env: process.env as Record<string, string>, fetch: quietSignInService })
    const [mia, victor, lena, olga, sven] = await Promise.all([addPerson(desk.program, 'Mia', { finance: ['legal-desk', 'operator'] }), addPerson(desk.program, 'Victor', { finance: ['legal-desk', 'operator'] }), addPerson(desk.program, 'Lena', { finance: ['legal-desk'] }), addPerson(desk.program, 'Olga', { finance: ['operator'] }), addPerson(desk.program, 'Sven', { sales: ['operator'] })])
    Object.assign(desk, { mia, victor, lena, olga, sven })
    return desk
  }

  private get connections(): string {
    return `    connections:
      contracts:
        kind: sharepoint
        settings:
          sites: ["${SITE}"]
          files: { folder: "${SITE}/Contracts", may_write: true }
          sign_in: { person: { authorize_url: "${LOGIN}/authorize", token_url: "${LOGIN}/token", client_id: "${DEV_ENTRA.connections.clientId}", scope: offline_access Sites.ReadWrite.All, client_in: body } }
        secret: { env: SHAREPOINT_CLIENT }
      tickets:
        kind: servicenow
        settings: { url: "${this.world.urls.servicely}", sign_in: { basic: { user: svc.agents } } }
        secret: { env: TICKETS }
      archive:
        kind: sftp
        settings: { host: 127.0.0.1, port: ${this.sftp.port}, user: ${DEV_SFTP.clerk.user}, host_key: "${this.sftp.hostKey}", folder: ${DEV_SFTP.home}/archive, may_write: true }
        secret: { env: ARCHIVE }
`
  }

  /** The program believes that it speaks to Microsoft: the addresses of the made-up service become Microsoft's own on their way, and back. */
  private readonly answer = async (request: Request): Promise<Response> => {
    const { host, pathname, search } = new URL(request.url)
    const path = decodeURIComponent(pathname)
    if (!pathname.endsWith('/token')) this.asked.push(`${request.method} ${path}`)
    const body = await request.arrayBuffer()
    const answer = await this.onTheWay({ method: request.method, path }, () => fetch(`${this.apps.url}/${host}${pathname}${search}`, { method: request.method, headers: request.headers, redirect: 'manual', ...(body.byteLength > 0 && { body }) }))
    const own = (text: string) => text.replaceAll(`${this.apps.url}/`, 'https://')
    const headers = new Headers(answer.headers)
    const place = headers.get('location')
    if (place) headers.set('location', own(place))
    if (!/json/.test(headers.get('content-type') ?? '') || pathname.includes('download.aspx')) return new Response(answer.body, { status: answer.status, headers })
    headers.delete('content-length')
    return new Response(own(await answer.text()), { status: answer.status, headers })
  }

  /** The release as an administrator has it on, and the accounts that people have connected. The word of the refusal, when there is one. */
  async activate(change: NonNullable<Parameters<typeof installedRelease>[1]>['change'] = {}): Promise<string | null> {
    const releaseId = await installedRelease(this.program, { files: exampleFiles('contract-changes'), change })
    const [{ digest }] = (await this.t.owner`select digest from releases where id = ${releaseId}`) as [{ digest: string }]
    const { store, releases } = this.program.runtime
    await openConnections(store, 'finance', (await releases.load('finance', digest))!)
    const active = await releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
    return active.kind === 'refused' ? active.message : null
  }

  /** The whole way over the page of Microsoft, where the made-up person says yes. */
  async connect(person: TestCaller, as: string): Promise<void> {
    const { status, headers } = await call(this.program, person, 'POST', `${AREA}/my-connections/contracts/connect`)
    if (status !== 303) throw new Error(`no way to Microsoft: ${status}`)
    const agreed = await fetch(headers.get('location')!.replace('https://', `${this.apps.url}/`) + `&as=${as}`, { redirect: 'manual' })
    const attempt = headers.getSetCookie().map((line) => line.split(';')[0]).join('; ')
    const done = await call(this.program, { ...person, headers: { ...person.headers, cookie: `${person.headers.cookie}; ${attempt}` } }, 'GET', `/connect/callback${new URL(agreed.headers.get('location')!).search}`)
    if (!String(done.body).includes('Your account is connected')) throw new Error(`not connected: ${done.status} ${String(done.body).slice(0, 400)}`)
  }

  /** Somebody puts a file into SharePoint with a browser. */
  put = (path: string, bytes: Uint8Array): Promise<unknown> => this.apps.do('microsoft', 'file', { in: 'Finance/Contracts', path, base64: Buffer.from(bytes).toString('base64'), by: 'olivia' })
  /** What is in the library, by its path. */
  inSharePoint(): Map<string, FileThere> {
    const { drives } = this.apps.state('microsoft') as { drives: Record<string, { items: Array<FileThere & { path: string }> }> }
    return new Map((drives['Finance/Contracts']?.items ?? []).filter(({ sha256 }) => sha256 !== undefined).map((item) => [item.path, { ...item, name: item.path.split('/').pop()! }]))
  }
  atTicket(): FileThere[] {
    const all = (this.world.state() as unknown as { servicely: { attachments?: Array<{ file_name: string; sha256: string; size: number }> } }).servicely.attachments ?? []
    return all.map(({ file_name: name, sha256, size }) => ({ name, sha256, size }))
  }
  /** The bytes of a file in the archive, or null. */
  inArchive = (name: string): Uint8Array | null => this.sftp.read(`${DEV_SFTP.home}/archive/${name}`)

  /** From here on two copies do the work, and a test can kill them. */
  async inTwoCopies(): Promise<void> {
    await this.program.stop()
    // nobody signs in with a browser any more, and a program of its own would wait for the service of the sign-in
    this.settings = this.settings.replaceAll('https://studio.example.com', 'http://127.0.0.1:1')
    this.copies = [await this.oneMore(), await this.oneMore()]
  }
  oneMore = (): Promise<OwnProcess> => startProcess(this.t, this.settings)

  /** Asks the program, or one of its copies, and the next one when that one has just fallen. A request that is sent once more has the same key. */
  async ask(who: TestCaller, method: string, path: string, body?: unknown): Promise<any> {
    const key = crypto.randomUUID()
    for (const last = Date.now() + 60_000; ; await Bun.sleep(100)) {
      const copy = this.copies[Math.floor(Math.random() * this.copies.length)]
      const answer = await call(copy ? ({ url: copy.url } as Program) : this.program, who, method, `${AREA}${path}`, body, { 'idempotency-key': key }).catch((error: Error) => {
        if (!copy) throw error
        return null
      })
      if (answer && answer.status < 300) return answer.body
      if (!copy || (answer && answer.status < 500) || Date.now() > last) throw new Error(`${method} ${path}: ${answer?.status ?? 'no answer'} ${JSON.stringify(answer?.body)}`)
    }
  }
  /** Hands in the new contract and starts the comparison in the name of this person. */
  async begin(supplier: string, bytes: Uint8Array, { by = this.mia, folder = `Comparisons ${supplier}`, ticket: about = ticket(1), name = 'New contract.pdf' } = {}): Promise<string> {
    const { id } = await this.ask(by, 'POST', `/files?name=${encodeURIComponent(name)}`, new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }))
    return (await this.ask(by, 'POST', '/workflows/compare-contract/runs', { input: { ticket: about, supplier, contract: id, folder }, inMyName: true })).runId
  }
  /** What is in the record of a run, as the person of the run reads it: an operator does not see what came with the account of somebody else. */
  events = async (runId: string, by = this.mia): Promise<any[]> => (await this.ask(by, 'GET', `/runs/${runId}/events?limit=200`)).events.map(({ event }: any) => event)
  /** The run as soon as it waits for somebody, or when it is over. */
  async atRest(runId: string, after: readonly string[] = []): Promise<any> {
    // what a killed copy left is taken over only after a while, and a test kills many
    for (const last = Date.now() + (this.copies.length > 0 ? 400_000 : 60_000); ; await Bun.sleep(40)) {
      const run = await this.ask(this.olga, 'GET', `/runs/${runId}`)
      if (run.endedAt !== null || run.waitsFor.some(({ id }: { id: string }) => !after.includes(id))) return run
      if (Date.now() > last) throw new Error(`The run ${runId} waits for nobody: ${JSON.stringify([run, (await this.events(runId)).map(({ type }) => type).slice(-4)])}`)
    }
  }
  /** Says yes to whatever this run asks, each time whoever has the role for it, until it is over. */
  async toTheEnd(runId: string, saw: (approval: any) => void | Promise<void> = () => {}): Promise<any> {
    const said: string[] = []
    for (;;) {
      const run = await this.atRest(runId, said)
      if (run.endedAt !== null) return run
      for (const { id, about, role } of run.waitsFor.filter(({ id }: { id: string }) => !said.includes(id))) {
        if (about !== 'approval') throw new Error(`The run waits for something else: ${about}`)
        const who = role === 'operator' ? this.olga : this.lena
        await saw(await this.ask(who, 'GET', `/approvals/${id}`))
        await this.ask(who, 'POST', `/approvals/${id}/decide`, { answer: 'yes' })
        said.push(id)
      }
    }
  }
  whyFailed = async (runId: string, by = this.mia): Promise<string> => (await this.events(runId, by)).flatMap(({ problem }) => (problem ? [`${problem.code}: ${problem.message}`] : [])).join('\n')

  async close(): Promise<void> {
    killAll()
    await this.t?.drop()
    await this.door.stop(true)
    this.company.close()
    await Promise.all([this.apps.stop(), this.business.stop(), this.sftp.stop(), this.model.stop()])
  }
}
