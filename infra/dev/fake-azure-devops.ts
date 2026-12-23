#!/usr/bin/env bun
/**
 * The Azure DevOps of the local stack (RPO-3.1, service `fake-azure-devops`, port 4141): a made-up Azure DevOps Services
 * with the Microsoft Entra tenant that its organisation signs in with. Development and tests only: with NEXGILE_ENV set to
 * staging or production it exits 1 at once. It listens on 127.0.0.1 and calls nothing.
 *
 * The fake is the one the platform's tests use (`apps/platform-api/test/fakes/fake-azure-devops.ts`). A request names the
 * real host in `x-fake-host` (`dev.azure.com`); under its own name the server answers:
 *
 * - `GET /healthz`: `{ ok: true }`;
 * - `GET /_dev`: what is in it: the organisation, the made-up apps, secret, certificate and token to enter in Nexgile, and
 *   the commands;
 * - `GET /_dev/requests`: the last 200 requests (never a credential) and the number of them all;
 * - `POST /_dev/<command>` with JSON, to change what is in it by hand or from an end-to-end test (`commandsOf` below), such as
 *   `curl -d '{"organisation":"fabrikam","project":"Shop","repositories":2000}' http://127.0.0.1:4141/_dev/repository`.
 *
 * What is in it is made up and gone when it stops. A test makes its own organisation and app, so that tests which use the
 * same server do not meet.
 *
 * Usage: bun infra/dev/fake-azure-devops.ts [--port 4141]
 */
import { madeUpCertificate, type AppCertificate } from '../../apps/platform-api/test/fakes/certificate.ts'
import { createFakeAzureDevOps, type AccessLevel, type FakeAzureDevOps, type ProjectRole } from '../../apps/platform-api/test/fakes/fake-azure-devops.ts'
import { serveSources, type FaultMatch, type SourceFake, type SourceFault, type SourceServer } from '../../apps/platform-api/test/fakes/source-server.ts'
import { refuseOutsideDevelopment } from './guard.ts'

export const FAKE_AZURE_DEVOPS_PORT = 4141

/** Made up: they open nothing but this server. */
export const DEV_AZURE_DEVOPS = {
  organisation: 'fabrikam',
  /** A service principal with the access level Basic that may read and write in both projects. */
  app: { clientId: '5d3a9c1e-0000-4000-a000-000000000001', name: 'Nexgile', secret: 'made-up-azure-devops-secret' },
  /** The same rights, signed in with a certificate that this server makes when it starts. */
  certificateApp: { clientId: '5d3a9c1e-0000-4000-a000-000000000002', name: 'Nexgile with a certificate' },
  /** Not finished: the access level Stakeholder, which has no repositories. */
  stakeholder: { clientId: '5d3a9c1e-0000-4000-a000-000000000003', name: 'Nexgile without a licence', secret: 'made-up-azure-devops-secret-stakeholder' },
  person: { email: 'owner@acme.test', token: 'made-up-azure-devops-personal-token' },
} as const

/** Names as people give them: a space, an umlaut and an ampersand are allowed in both. */
const REPOSITORIES: ReadonlyArray<readonly [string, string, { defaultBranch?: string | null; disabled?: boolean }?]> = [
  ['Shop', 'web'],
  ['Shop', 'Order service'],
  ['Shop', 'infrastructure', { defaultBranch: 'trunk' }],
  ['Shop', 'old shop', { disabled: true }],
  ['Rückgaben & Zahlung', 'Rückgaben'],
  ['Rückgaben & Zahlung', 'empty', { defaultBranch: null }],
]

export interface FakeAzureDevOpsServer {
  server: SourceServer
  azure: FakeAzureDevOps
  certificate: AppCertificate
}

function fill(azure: FakeAzureDevOps): AppCertificate {
  const { app, certificateApp, stakeholder, person } = DEV_AZURE_DEVOPS
  const certificate = madeUpCertificate()
  azure.app(app)
  azure.certificateApp(certificateApp.clientId, certificate)
  azure.app(stakeholder)
  const org = azure.organisation(DEV_AZURE_DEVOPS.organisation)
  for (const [project, name, options] of REPOSITORIES) {
    org.project(project)
    org.repository(project, name, options)
  }
  const projects: Record<string, ProjectRole> = Object.fromEntries(REPOSITORIES.map(([project]) => [project, 'contributor']))
  for (const id of [app.clientId, certificateApp.clientId, person.email]) org.user(id, { projects })
  org.user(stakeholder.clientId, { level: 'stakeholder', projects })
  org.token(person.token, { person: person.email })
  return certificate
}

// ── commands ───────────────────────────────────────────────────────────────

type Input = Record<string, any>

class BadCommand extends Error {}

function commandsOf({ azure, server }: FakeAzureDevOpsServer): Record<string, { takes: string; run(input: Input): unknown }> {
  const need = <T>(value: T | null | undefined, what: string): T => {
    if (value === undefined || value === null || value === '') throw new BadCommand(`${what} is missing`)
    return value
  }
  const orgOf = (i: Input) => azure.organisation(need(i.organisation, 'organisation'))
  return {
    app: {
      takes: '{ clientId, tenant?, name?, secret?, certificate?, secretExpiresAt?, remove? }: an app registration of the tenant',
      run: i => (i.remove ? azure.removeApp(need(i.clientId, 'clientId')) : azure.app({ clientId: need(i.clientId, 'clientId'), tenant: i.tenant, name: i.name, secret: i.secret, certificate: i.certificate, secretExpiresAt: i.secretExpiresAt })),
    },
    tenant: { takes: '{ name }: another tenant, for an app that is in the wrong one', run: i => ({ id: azure.tenant(need(i.name, 'name')) }) },
    user: {
      takes: '{ organisation, identity: <client id> | <e-mail address>, level?: "express" | "stakeholder" | "advanced" | "none", projects?: { <project>: "reader" | "contributor" }, remove? }: a user of the organisation ("express" is Basic)',
      run(i) {
        const org = orgOf(i)
        const identity = need(i.identity, 'identity') as string
        if (i.remove) return org.removeUser(identity)
        for (const project of Object.keys(i.projects ?? {})) org.project(project)
        org.user(identity, { level: i.level as AccessLevel | undefined, projects: i.projects })
      },
    },
    repository: {
      takes: '{ organisation, project, name?, repositories?, defaultBranch?: <name> | null, branches?: [name], disabled?, rename?, remove? }: a repository, or `repositories` made-up ones',
      run(i) {
        const org = orgOf(i)
        const project = need(i.project, 'project') as string
        org.project(project)
        if (i.repositories) return org.fill(project, i.repositories)
        const name = need(i.name, 'name') as string
        if (i.remove) return org.removeRepository(project, name)
        const repo = org.repository(project, name, { ...(i.defaultBranch === undefined ? {} : { defaultBranch: i.defaultBranch }) })
        if (i.disabled !== undefined) repo.disabled = i.disabled === true
        const at = Object.values(repo.branches)[0] ?? '0123456789abcdef0123456789abcdef01234567'
        for (const branch of (i.branches ?? []) as string[]) repo.branches[branch] ??= at
        if (i.rename) repo.name = i.rename
        return { id: repo.id }
      },
    },
    project: {
      takes: '{ organisation, project, rename?, remove? }: a project',
      run(i) {
        const project = orgOf(i).project(need(i.project, 'project'))
        if (i.remove) project.remove()
        else if (i.rename) project.rename(i.rename)
        return { id: project.id }
      },
    },
    token: {
      takes: '{ organisation, token, person: <e-mail address>, expiresAt?, revoke? }: a personal access token of a user',
      run: i => (i.revoke ? orgOf(i).revoke(need(i.token, 'token')) : orgOf(i).token(need(i.token, 'token'), { person: need(i.person, 'person'), expiresAt: i.expiresAt })),
    },
    commit: {
      takes: '{ organisation, project, name, files: { <path>: <text> | null }, branch?, from?, message? }: one commit on a branch, which is made when it is not there (from `from` or the default branch); null removes a file',
      run(i) {
        const repo = orgOf(i).repository(need(i.project, 'project'), need(i.name, 'name'))
        return { commit: repo.write(i.branch ?? repo.defaultBranch ?? 'main', need(i.files, 'files'), { message: i.message, from: i.from }) }
      },
    },
    pull_request: {
      takes: '{ organisation, project, name, source?, target?, title?, description?, draft?, labels?, complete?: <number>, squash?, abandon?: <number> }: opens a pull request, or completes or abandons one; the answer lists them all with their statuses and comments',
      run(i) {
        const repo = orgOf(i).repository(need(i.project, 'project'), need(i.name, 'name'))
        const known = (id: number) => need(repo.pullRequests.find(pr => pr.id === id), `the pull request ${id}`).id
        const opened = i.source ? repo.pullRequest({ source: i.source, target: i.target, title: i.title, description: i.description, draft: i.draft, labels: i.labels }).id : null
        if (i.complete && !repo.complete(known(i.complete), { squash: i.squash })) throw new BadCommand(`the pull request ${i.complete} has conflicts`)
        if (i.abandon) repo.abandon(known(i.abandon))
        return { opened, pullRequests: repo.pullRequests }
      },
    },
    throttle: { takes: '{ retryAfter?, remaining?, limit?, reset?, times? }: the next answers say to slow down, with status 200 as Azure DevOps does', run: ({ times, ...headers }) => azure.throttle(headers, times) },
    fail: {
      takes: '{ match: { method?, host?, path?, skip?, times? }, fault: { kind: "status", status, retryAfter? } | { kind: "slow", ms } | { kind: "cut", afterBytes? } } orders a failure; { clear: true } takes every one back',
      run(i) {
        if (i.clear) return server.clearFaults()
        const fault = need(i.fault, 'fault') as SourceFault
        if (!['status', 'slow', 'cut'].includes(fault.kind)) throw new BadCommand('fault.kind is status, slow or cut')
        server.fail((i.match ?? {}) as FaultMatch, fault)
      },
    },
  }
}

/** The server under its own name: health, what is in it, and the commands. */
function ownPages(made: () => FakeAzureDevOpsServer): SourceFake {
  const json = (status: number, body: object) => ({ status, body })
  const mine = (host: string) => /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)
  let commands: ReturnType<typeof commandsOf> | null = null
  return {
    answersFor: mine,
    failure: status => json(status, { error: 'ordered' }),
    handle(request) {
      const { pathname } = request.url
      if (pathname === '/healthz') return json(200, { ok: true })
      const { azure, certificate, server } = made()
      commands ??= commandsOf(made())
      if (pathname === '/_dev' && request.method === 'GET') {
        const { organisation, app, certificateApp, stakeholder, person } = DEV_AZURE_DEVOPS
        return json(200, {
          organisation: `https://dev.azure.com/${organisation}`,
          tenant: azure.tenantName,
          tenantId: azure.tenantId,
          apps: { app, certificateApp: { ...certificateApp, ...certificate }, stakeholder },
          person,
          repositories: REPOSITORIES.map(([project, name]) => `${project}/${name}`),
          commands: Object.fromEntries(Object.entries(commands).map(([name, c]) => [`POST /_dev/${name}`, c.takes])),
        })
      }
      if (pathname === '/_dev/requests' && request.method === 'GET') return json(200, { requests: server.requests, last: server.seen.filter(s => !mine(s.host)).slice(-200) })
      const command = commands[/^\/_dev\/(\w+)$/.exec(pathname)?.[1] ?? '']
      if (!command) return json(404, { error: 'not here: GET /_dev lists the commands' })
      if (request.method !== 'POST') return json(405, { error: `POST ${pathname} takes ${command.takes}` })
      try {
        return json(200, (command.run(JSON.parse(Buffer.from(request.body).toString() || '{}') as Input) as object | undefined) ?? { ok: true })
      } catch (error) {
        return json(400, { error: (error as Error).message, takes: command.takes })
      }
    },
  }
}

export async function startFakeAzureDevOps(options: { port?: number; hostname?: string } = {}): Promise<FakeAzureDevOpsServer> {
  const azure = createFakeAzureDevOps()
  const certificate = fill(azure)
  let made: FakeAzureDevOpsServer | null = null
  const server = await serveSources([azure, ownPages(() => made!)], { port: options.port ?? FAKE_AZURE_DEVOPS_PORT, hostname: options.hostname })
  made = { server, azure, certificate }
  return made
}

export function parseArgs(argv: readonly string[], env: Record<string, string | undefined> = process.env): { port: number } {
  let port = Number(env.NEXGILE_DEV_AZURE_DEVOPS_PORT || FAKE_AZURE_DEVOPS_PORT)
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] !== '--port') throw new Error(`unknown option ${argv[i]}`)
    port = Number(argv[++i])
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`--port ${port} is not a port number`)
  return { port }
}

async function main(): Promise<void> {
  refuseOutsideDevelopment('fake-azure-devops')
  const { port } = parseArgs(process.argv.slice(2))
  const { server, azure } = await startFakeAzureDevOps({ port })
  console.log(`[fake-azure-devops] listening on ${server.url}: https://dev.azure.com/${DEV_AZURE_DEVOPS.organisation}, tenant ${azure.tenantName} (made up); what to enter in Nexgile and the commands: ${server.url}/_dev`)
  const stop = async () => {
    await server.stop()
    process.exit(0)
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(`[fake-azure-devops] ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
}
