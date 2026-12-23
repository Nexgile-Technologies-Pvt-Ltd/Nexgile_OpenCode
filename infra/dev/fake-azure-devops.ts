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
import { serveSources, type SourceServer } from '../../apps/platform-api/test/fakes/source-server.ts'
import { BadCommand, failCommand, need, ownPages, portOf, runMadeUp, type Commands, type Input } from './made-up-server.ts'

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

function commandsOf(azure: FakeAzureDevOps, server: () => SourceServer): Commands {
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
    fail: failCommand(server),
  }
}

export async function startFakeAzureDevOps(options: { port?: number; hostname?: string } = {}): Promise<FakeAzureDevOpsServer> {
  const azure = createFakeAzureDevOps()
  const certificate = fill(azure)
  let made: SourceServer | null = null
  const server = () => made!
  const holds = () => {
    const { organisation, app, certificateApp, stakeholder, person } = DEV_AZURE_DEVOPS
    return {
      organisation: `https://dev.azure.com/${organisation}`,
      tenant: azure.tenantName,
      tenantId: azure.tenantId,
      apps: { app, certificateApp: { ...certificateApp, ...certificate }, stakeholder },
      person,
      repositories: REPOSITORIES.map(([project, name]) => `${project}/${name}`),
    }
  }
  made = await serveSources([azure, ownPages({ server, holds, commands: commandsOf(azure, server) })], { port: options.port ?? FAKE_AZURE_DEVOPS_PORT, hostname: options.hostname })
  return { server: made, azure, certificate }
}

export const parseArgs = (argv: readonly string[], env: Record<string, string | undefined> = process.env) => portOf(argv, env.NEXGILE_DEV_AZURE_DEVOPS_PORT, FAKE_AZURE_DEVOPS_PORT)

if (import.meta.main) {
  runMadeUp('fake-azure-devops', async () => {
    const { server, azure } = await startFakeAzureDevOps(parseArgs(process.argv.slice(2)))
    return { server, says: `https://dev.azure.com/${DEV_AZURE_DEVOPS.organisation}, tenant ${azure.tenantName} (made up)` }
  })
}
