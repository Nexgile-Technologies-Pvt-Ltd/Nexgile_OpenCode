#!/usr/bin/env bun
/**
 * PRQ-3: workspaces of the local stack reach the made-up Azure DevOps and Bitbucket (`fake-azure-devops.ts`, `fake-bitbucket.ts`) under their real names. platform-api
 * already does (`AZURE_DEVOPS_FAKE_URL`, `BITBUCKET_FAKE_URL`); a runner container would go to the real `dev.azure.com`, where the made-up repositories are not.
 *
 * `up`, after `NEXGILE_DEV_RUNNERS=provider bun run cloud:dev --detach` and again after `bun run runner:image`:
 *
 * 1. makes a certificate for the names, in `<data>/made-up-names/`, and lets the runner image trust it (`nexgile/cloud-runner:dev` gets one layer more);
 * 2. makes the runners' network again with addresses that no company network has, since a workspace's egress gateway goes to no private address;
 * 3. starts one container there that has the names, and passes each request on to this program;
 * 4. stays, and passes the requests on to the made-up hosts on 127.0.0.1 with the name in `x-fake-host`; it answers those for the made-up sites of the web itself, over plain HTTP
 *    (`made-up-sites.ts`, for the search of an agent of Specs). Ctrl+C ends it.
 *
 * `down` takes the container, the network and the layer away. Development only, on Docker Engine for Linux; nothing of it goes to the internet. The gateway's list of
 * allowed hosts, its check of addresses and the certificate check of Git stay as they are.
 *
 * Usage: bun infra/dev/made-up-names.ts up|down
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { refuseOutsideDevelopment } from './guard.ts'
import { ensureTlsCert } from './fake-github/tls.ts'
import { answerAsSite, MADE_UP_SEARCH, MADE_UP_SITES } from './made-up-sites.ts'

const DATA = join(import.meta.dir, '../.data')
const IMAGE = 'nexgile/cloud-runner:dev'
/** The image as it was built, while the other one trusts the certificate. */
const PLAIN = 'nexgile/cloud-runner:without-made-up-names'
const NETWORK = 'nexgile-runners'
const CONTAINER = 'nexgile-made-up-names'
/** Routed nowhere but here; private and documentation ranges are refused by the gateway. */
const SUBNET = '11.22.33.0/24'
const PORT = 4144
const SITES_PORT = 4147
const [AZURE_DEVOPS, BITBUCKET] = [Number(process.env.NEXGILE_DEV_AZURE_DEVOPS_PORT) || 4141, Number(process.env.NEXGILE_DEV_BITBUCKET_PORT) || 4142]

/** Where each name is answered. */
export const MADE_UP_NAMES: Readonly<Record<string, number>> = { 'dev.azure.com': AZURE_DEVOPS, 'bitbucket.org': BITBUCKET, 'api.bitbucket.org': BITBUCKET, 'bitbucket.contoso.test': BITBUCKET }

/** Passes a request that came under one of the names on to its made-up host. */
export async function passOn(req: Request, names: Readonly<Record<string, number>> = MADE_UP_NAMES): Promise<Response> {
  const url = new URL(req.url)
  const host = (req.headers.get('host') ?? '').toLowerCase().replace(/:443$/, '')
  const port = Object.hasOwn(names, host) ? names[host] : undefined
  if (!port) return new Response(`${host} is not made up here`, { status: 502 })
  const headers = new Headers(req.headers)
  headers.set('x-fake-host', host)
  for (const name of ['host', 'accept-encoding']) headers.delete(name)
  const answer = await fetch(`http://127.0.0.1:${port}${url.pathname}${url.search}`, { method: req.method, headers, body: req.body ? await req.arrayBuffer() : undefined, redirect: 'manual' })
  const said = new Headers(answer.headers)
  for (const name of ['content-encoding', 'content-length', 'transfer-encoding']) said.delete(name)
  return new Response(await answer.arrayBuffer(), { status: answer.status, headers: said })
}

function docker(args: string[], input?: string): string {
  const r = Bun.spawnSync(['docker', ...args], { stdin: input === undefined ? 'ignore' : Buffer.from(input), stderr: 'pipe' })
  if (r.exitCode !== 0) throw new Error(`docker ${args.slice(0, 2).join(' ')}: ${r.stderr.toString().trim().slice(0, 500)}`)
  return r.stdout.toString().trim()
}
const isThere = (kind: 'image' | 'network' | 'container', name: string): boolean => Bun.spawnSync(['docker', kind, 'inspect', name], { stdout: 'ignore', stderr: 'ignore' }).exitCode === 0

function down(): void {
  if (isThere('container', CONTAINER)) docker(['rm', '-f', CONTAINER])
  if (isThere('image', PLAIN)) {
    docker(['tag', PLAIN, IMAGE])
    docker(['rmi', PLAIN])
  }
  if (isThere('network', NETWORK) && docker(['network', 'inspect', '--format', '{{(index .IPAM.Config 0).Subnet}}', NETWORK]) === SUBNET) {
    docker(['network', 'rm', NETWORK])
    docker(['network', 'create', NETWORK])
  }
}

function up(): void {
  const tls = ensureTlsCert(join(DATA, 'made-up-names'), Object.keys(MADE_UP_NAMES).map(name => `DNS:${name}`).join(','))
  if ('error' in tls) throw new Error(tls.error)
  const certificate = readFileSync(tls.certFile, 'utf8')

  // the layer goes on the image as it was built, also after a new build
  const layer = docker(['image', 'inspect', '--format', '{{index .Config.Labels "nexgile.made-up-names"}}', IMAGE])
  if (layer !== 'yes') docker(['tag', IMAGE, PLAIN])
  const user = docker(['image', 'inspect', '--format', '{{.Config.User}}', PLAIN])
  const at = join(DATA, 'made-up-names', 'image')
  mkdirSync(at, { recursive: true })
  writeFileSync(join(at, 'ca.pem'), certificate)
  writeFileSync(join(at, 'Dockerfile'), [`FROM ${PLAIN}`, 'USER 0', 'COPY ca.pem /etc/ssl/made-up-names.pem', 'RUN chmod 644 /etc/ssl/made-up-names.pem && cat /etc/ssl/made-up-names.pem >> /etc/ssl/certs/ca-certificates.crt',
    'ENV NODE_EXTRA_CA_CERTS=/etc/ssl/made-up-names.pem', 'LABEL nexgile.made-up-names=yes', `USER ${user || '0'}`, ''].join('\n'))
  docker(['build', '-q', '-t', IMAGE, at])
  // with `--gitlab=fake` the runner reads the certificates of its own calls from that server's file instead
  const gitlab = join(DATA, 'fake-gitlab', 'tls', 'cert.pem')
  if (existsSync(gitlab) && !readFileSync(gitlab, 'utf8').includes(certificate.trim())) appendFileSync(gitlab, certificate)

  if (isThere('container', CONTAINER)) docker(['rm', '-f', CONTAINER])
  if (isThere('network', NETWORK) && docker(['network', 'inspect', '--format', '{{(index .IPAM.Config 0).Subnet}}', NETWORK]) !== SUBNET) docker(['network', 'rm', NETWORK])
  if (!isThere('network', NETWORK)) docker(['network', 'create', '--subnet', SUBNET, NETWORK])
  const gateway = docker(['network', 'inspect', '--format', '{{(index .IPAM.Config 0).Gateway}}', 'bridge'])
  Bun.serve({ hostname: gateway, port: PORT, idleTimeout: 120, maxRequestBodySize: 1_000_000_000, tls: { cert: Bun.file(tls.certFile), key: Bun.file(tls.keyFile) }, fetch: req => passOn(req) })
  Bun.serve({ hostname: gateway, port: SITES_PORT, fetch: answerAsSite })
  docker(['run', '-d', '--name', CONTAINER, '--network', NETWORK, ...[...Object.keys(MADE_UP_NAMES), ...MADE_UP_SITES].flatMap(name => ['--network-alias', name]), '--no-healthcheck', '--user', '0', '--entrypoint', 'bun', IMAGE, '-e',
    `const { connect, createServer } = require('node:net'); for (const [at, to] of [[443, ${PORT}], [80, ${SITES_PORT}]]) createServer(a => { const b = connect(to, '${gateway}'); a.pipe(b); b.pipe(a); a.on('error', () => b.destroy()); b.on('error', () => a.destroy()) }).listen(at, '0.0.0.0')`])
  console.log(`[made-up-names] workspaces reach ${Object.keys(MADE_UP_NAMES).join(', ')} on this machine. Ctrl+C ends it; \`bun infra/dev/made-up-names.ts down\` takes it away.\n[made-up-names] For the search of an agent of Specs platform-api runs with SPECS_WEB_SEARCH_URL='${MADE_UP_SEARCH}'`)
}

if (import.meta.main) {
  refuseOutsideDevelopment('made-up-names')
  const what = process.argv[2]
  if (what === 'up') up()
  else if (what === 'down') down()
  else {
    console.error('usage: bun infra/dev/made-up-names.ts up|down')
    process.exit(2)
  }
}
