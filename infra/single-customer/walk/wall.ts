/**
 * The edge of the closed network in the walk (apps/web/e2e/walks/installation): the only thing that the machine of an installation finds outside itself. It is the made-up company (its sign-in, its GitHub, its
 * model, its key service, its mail server, its Jira, and with `--proxy` its proxy) and the Slack that it lets through, its name service, and the gateway whose log says what anybody on the machine wanted from outside.
 *
 * It runs in a container of its own, on a network without a way out, which also has the addresses of the company's services (`addressOf`):
 *
 *   bun infra/single-customer/walk/wall.ts --state <folder> --machine <address> --here <address> [--only-proxy]
 *
 * In the folder: `authority.pem` and `authority.key` (made by the walk), then `gateway.jsonl` (the log, one `Seen` in each line), `github.json` (the App of the made-up GitHub) and
 * `ready`. With `--only-proxy` the name service knows the installation and the proxy, and nobody else: everything has to go through the proxy.
 *
 * What is asked for with an address and not with a name is seen by witness.py, which looks at the packets themselves.
 */
import { createSocket } from 'node:dgram'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer as createPlainServer, request as askPlain, type IncomingMessage, type ServerResponse } from 'node:http'
import { createServer, request as askTls } from 'node:https'
import { connect } from 'node:net'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { DEV_OIDC_CLIENT_ID, DEV_OIDC_CLIENT_SECRET } from '../../../apps/platform-api/scripts/dev-oidc.ts'
import { startFakeLlmServer } from '../../../apps/electron/e2e/support/fake-llm-server.ts'
import { startFakeOidcServer, type FakeOidcPerson } from '../../../packages/server-core/src/account/__tests__/fake-oidc-server.ts'
import { certificateFor } from '../../dev/authority.ts'
import { startFakeApps } from '../../dev/fake-apps.ts'
import { startFakeDocuments } from '../../dev/fake-documents.ts'
import { startFakeGitHub } from '../../dev/fake-github/server.ts'
import { refuseOutsideDevelopment } from '../../dev/guard.ts'
import { startKeyService } from './key-service.ts'
import { startMailServer } from './mail-server.ts'
import { walkModel } from './model.ts'
import { addressOf, ANSWERED, COMPANY, GITHUB_SECRET, hereOf, isOfSite, MESSAGES_PORT, MODEL, MORE_PEOPLE, OUTSIDE, PEOPLE_PORTS, PROXY_PORT, SITE, STORYTELLER, WEBHOOK_SECRET, type Seen } from './names.ts'

refuseOutsideDevelopment('the made-up company')
const { values } = parseArgs({ options: { state: { type: 'string' }, machine: { type: 'string' }, here: { type: 'string' }, 'only-proxy': { type: 'boolean', default: false } } })
const { state, machine, here } = values as { state: string; machine: string; here: string }
const isOnlyProxy = values['only-proxy']!

const log = join(state, 'gateway.jsonl')
const seen = (one: Seen extends infer S ? (S extends Seen ? Omit<S, 'at'> : never) : never) => appendFileSync(log, `${JSON.stringify({ ...one, at: Date.now() })}\n`)
const authority = { certificate: readFileSync(join(state, 'authority.pem'), 'utf8'), key: readFileSync(join(state, 'authority.key'), 'utf8') }
const shown = certificateFor(authority, ANSWERED as [string, ...string[]])

// ─── the company's services, on this container's own address ─────────────────────────────────────────────────────────────

const people: FakeOidcPerson[] = [...JSON.parse(readFileSync(join(import.meta.dirname, '../../dev/seed/users.json'), 'utf8')), ...Object.values(MORE_PEOPLE)]
const login = await startFakeOidcServer({ clientId: DEV_OIDC_CLIENT_ID, clientSecret: DEV_OIDC_CLIENT_SECRET, users: people, issuer: `https://${COMPANY.login}`, returnsBelow: 'acme.test' })
const github = await startFakeGitHub({
  port: PEOPLE_PORTS.github, hostname: '0.0.0.0', tlsPort: 0, dataDir: join(state, 'github'), publicUrl: `https://${COMPANY.github}`, webhookSecret: WEBHOOK_SECRET, clientSecret: GITHUB_SECRET, lazyRepos: true,
  callbackUrl: `https://${SITE.app}/api/v1/git/github/callback`, webhookTarget: `https://${SITE.app}/api/v1/webhooks/github`, log: (line) => console.log(`[github] ${line}`),
})
if (!github.tlsPort) throw new Error(`the made-up GitHub has no TLS: ${github.tlsError}`)
const models = await startFakeLlmServer({ reply: 'Yes.', model: MODEL, respond: walkModel(), autoModeReview: 'allow' })
const keys = await startKeyService(join(state, 'key-service.key'))
// their people are told what to do from outside the closed network (apps/web/e2e/walks/installation/doors.ts)
await startFakeApps({ port: PEOPLE_PORTS.slack, hostname: '0.0.0.0', ownNames: ['slack'] })
await startFakeDocuments({ port: PEOPLE_PORTS.jira, hostname: '0.0.0.0' })
writeFileSync(join(state, 'github.json'), JSON.stringify({ id: github.appId, slug: github.appSlug, clientId: github.clientId, clientSecret: github.clientSecret, privateKey: github.privateKeyPem }), { mode: 0o600 })

const portOf = (url: string) => Number(new URL(url).port)
/** Where the names are answered here. The made-up GitHub makes its links from how it was asked, so it is asked over TLS. `below`: a program that plays several services has each of them below its name. */
const BEHIND: Record<string, { at?: string; port: number; isTls: boolean; below?: string }> = {
  [COMPANY.login]: { port: login.port, isTls: false },
  [COMPANY.github]: { port: github.tlsPort, isTls: true },
  [COMPANY.models]: { port: portOf(models.baseUrl), isTls: false },
  [COMPANY.storyteller]: { at: STORYTELLER.host, port: STORYTELLER.port, isTls: false },
  [COMPANY.keys]: { port: keys.port, isTls: false },
  [COMPANY.jira]: { port: PEOPLE_PORTS.jira, isTls: false },
  ...Object.fromEntries(Object.values(OUTSIDE).map((name) => [name, { port: PEOPLE_PORTS.slack, isTls: false, below: `/${name}` }])),
}

const front = (req: IncomingMessage, res: ServerResponse) => {
  const host = String(req.headers.host ?? '').replace(/:\d+$/, '')
  const to = BEHIND[host]
  const { pathname } = new URL(req.url ?? '/', 'https://x')
  const note = (status: number) => seen({ kind: 'request', to: host, method: req.method ?? '', path: pathname, status })
  if (!to) {
    note(404)
    return void res.writeHead(404).end()
  }
  // `agent: false`: Bun takes a line again that it asked to be closed, when the answer says keep-alive
  const onwards = (to.isTls ? askTls : askPlain)({ host: to.at ?? '127.0.0.1', port: to.port, method: req.method, path: `${to.below ?? ''}${req.url}`, headers: { ...req.headers, connection: 'close' }, agent: false, rejectUnauthorized: false } as object, (answer: IncomingMessage) => {
    note(answer.statusCode ?? 0)
    res.writeHead(answer.statusCode ?? 502, answer.headers)
    answer.pipe(res)
  })
  onwards.on('error', () => {
    note(502)
    if (!res.headersSent) res.writeHead(502)
    res.end()
  })
  req.pipe(onwards)
}
// plain HTTP is answered too: what comes there is an entry of the log that nobody may cause
const site = createServer(shown, front).listen(443, '0.0.0.0')
// a line that stays open: what is said on it goes to the other end as it is
site.on('upgrade', (req: IncomingMessage, socket: import('node:stream').Duplex, head: Buffer) => {
  const host = String(req.headers.host ?? '')
  const to = BEHIND[host]
  seen({ kind: 'request', to: host, method: 'line', path: new URL(req.url ?? '/', 'https://x').pathname, status: to?.below ? 101 : 404 })
  if (!to?.below) return void socket.end('HTTP/1.1 404 Not Found\r\nconnection: close\r\n\r\n')
  const onwards = connect(to.port, '127.0.0.1', () => {
    onwards.write(`GET ${to.below}${req.url} HTTP/1.1\r\n${Array.from({ length: req.rawHeaders.length / 2 }, (_, at) => `${req.rawHeaders[2 * at]}: ${req.rawHeaders[2 * at + 1]}`).join('\r\n')}\r\n\r\n`)
    if (head.length > 0) onwards.write(head)
    onwards.pipe(socket)
    socket.pipe(onwards)
  })
  for (const [one, other] of [[socket, onwards], [onwards, socket]] as const) one.on('error', () => other.destroy()).on('close', () => other.destroy())
})
// Jira says what happens in its tickets to an address on this machine alone, as in development: from here it goes on to the installation
createPlainServer((req, res) => {
  const onwards = askTls(`https://${SITE.app}${req.url}`, { method: req.method, headers: { ...req.headers, host: SITE.app, connection: 'close' } }, (answer) => {
    res.writeHead(answer.statusCode ?? 502, answer.headers)
    answer.pipe(res)
  })
  onwards.on('error', () => res.writeHead(502).end())
  req.pipe(onwards)
}).listen(MESSAGES_PORT, '127.0.0.1')
createPlainServer(front).listen(80, '0.0.0.0')
await startMailServer(shown, { port: 465, host: '0.0.0.0', got: (mail) => seen({ kind: 'mail', ...mail }) })

// ─── the company's proxy ─────────────────────────────────────────────────────────────────────────────────────────────────

const known = (host: string): string | null => isOfSite(host) ? machine : addressOf(host)
createPlainServer((req, res) => {
  const host = new URL(req.url ?? '/', 'http://x').hostname
  seen({ kind: 'proxy', to: `${host}:80`, isKnown: false })
  res.writeHead(403).end()
}).on('connect', (req: IncomingMessage, socket: import('node:net').Socket, head: Buffer) => {
  const [host = '', port = '443'] = (req.url ?? '').split(':')
  const address = known(host)
  seen({ kind: 'proxy', to: `${host}:${port}`, isKnown: address !== null })
  if (!address) return void socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
  const onwards = connect(Number(port), ANSWERED.includes(host) ? hereOf(host) : address, () => {
    socket.write('HTTP/1.1 200 Connection established\r\n\r\n')
    if (head.length > 0) onwards.write(head)
    onwards.pipe(socket)
    socket.pipe(onwards)
  })
  for (const [one, other] of [[socket, onwards], [onwards, socket]] as const) one.on('error', () => other.destroy()).on('close', () => other.destroy())
}).listen(PROXY_PORT, '0.0.0.0')

// ─── the name service ────────────────────────────────────────────────────────────────────────────────────────────────────

const names = createSocket('udp4')
const answers = (host: string) => (isOnlyProxy && host !== COMPANY.proxy && !isOfSite(host) ? null : known(host))
names.on('message', (question, from) => {
  let at = 12
  const labels: string[] = []
  while (question[at]) {
    labels.push(question.subarray(at + 1, at + 1 + question[at]!).toString('latin1'))
    at += question[at]! + 1
  }
  const end = at + 5
  const type = question.readUInt16BE(at + 1)
  const name = labels.join('.').toLowerCase()
  const address = answers(name)
  seen({ kind: 'name', name, isKnown: address !== null })
  const isAnswered = address !== null && type === 1
  const head = Buffer.from(question.subarray(0, 12))
  head.writeUInt16BE(0x8180 | (address === null ? 3 : 0), 2) // an answer; 3: there is no such name
  for (const [offset, count] of [[4, 1], [6, isAnswered ? 1 : 0], [8, 0], [10, 0]] as const) head.writeUInt16BE(count, offset)
  const answer = isAnswered ? Buffer.from([0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 30, 0, 4, ...address.split('.').map(Number)]) : Buffer.alloc(0)
  names.send(Buffer.concat([head, question.subarray(12, end), answer]), from.port, from.address)
})
await new Promise<void>((resolve) => names.bind(53, here, resolve))

writeFileSync(join(state, 'ready'), '')
console.log('the made-up company is there')
process.on('SIGTERM', () => {
  site.close()
  process.exit(0)
})
