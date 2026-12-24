/**
 * The local stack's fake GitLab (RUN-19 step 8, `bun run cloud:dev --gitlab=fake`): the same fake the tests use
 * (`apps/platform-api/test/fakes/fake-gitlab.ts`), served over HTTPS on https://localhost:4111 with a development
 * certificate of its own (made like the fake GitHub's, `infra/dev/fake-github/tls.ts`, in `<data>/fake-gitlab/tls/`).
 * PLT-06 accepts `https://` connections only; platform-api and the runner trust that certificate through the stack's
 * environment (`scripts/cloud-dev/services.ts`).
 *
 * It holds the group `acme`, its subgroup `acme/platform` and the project `acme/platform/api` (id 101), a real
 * repository kept in `<data>/fake-gitlab/git/` between starts, and
 * a group access token with `api`, `read_repository` and `write_repository`, made on the first start and kept in
 * `<data>/fake-gitlab/token` (mode 600). What is added while it runs (projects, tokens, webhooks, merge requests) is
 * kept in `state.json` there. `commands.ts` has the pages that change it by hand or from a test (`/_dev`) and the
 * webhooks it sends. The token is never printed: connect it with
 * `POST /api/v1/orgs/:orgId/git/connections` `{ "provider": "gitlab", "baseUrl": "https://localhost:4111", "token": … }`.
 *
 * Usage: bun infra/dev/fake-gitlab/server.ts [--port 4111] [--data-dir infra/.data]
 */
import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createFakeGitLab, type FakeGitLab } from '../../../apps/platform-api/test/fakes/fake-gitlab.ts'
import { ensureTlsCert } from '../fake-github/tls.ts'
import { refuseOutsideDevelopment } from '../guard.ts'
import { gitLabControls } from './commands.ts'

const REPO_ROOT = resolve(import.meta.dir, '..', '..', '..')

/** The seeded project, as the issue's acceptance criteria name it. */
export const DEV_GITLAB_PROJECT = { id: 101, fullPath: 'acme/platform/api' }

export interface DevGitLab {
  gitlab: FakeGitLab
  baseUrl: string
  /** The file holding the group token (read it; never print it). */
  tokenFile: string
  certFile: string
}

/** The group token kept in `<dir>/token`, made on the first start. */
export function devGitLabToken(dir: string): { token: string; file: string } {
  const file = join(dir, 'token')
  if (existsSync(file)) {
    const token = readFileSync(file, 'utf8').trim()
    if (/^glpat-[\w-]{20,}$/.test(token)) return { token, file }
  }
  mkdirSync(dir, { recursive: true })
  const token = `glpat-${randomBytes(15).toString('base64url')}`
  writeFileSync(file, `${token}\n`, { mode: 0o600 })
  chmodSync(file, 0o600)
  return { token, file }
}

/** Starts the fake on `port` over HTTPS with the seeded group, project and token; throws when no certificate can be made. */
export function startDevGitLab(o: { port: number; dataDir: string }): DevGitLab {
  const dir = join(o.dataDir, 'fake-gitlab')
  const tls = ensureTlsCert(join(dir, 'tls'))
  if ('error' in tls) throw new Error(`the fake GitLab serves HTTPS only and needs a certificate: ${tls.error}`)
  mkdirSync(join(dir, 'git'), { recursive: true })
  const controls = gitLabControls(() => gitlab, dir)
  const gitlab: FakeGitLab = createFakeGitLab({ port: o.port, baseUrl: (port) => `https://localhost:${port}`, tls, gitRoot: join(dir, 'git'), front: controls.front, changed: controls.changed })
  gitlab.addGroup({ id: 10, fullPath: 'acme' })
  gitlab.addGroup({ id: 11, fullPath: 'acme/platform', parentId: 10 })
  gitlab.addProject({ id: DEV_GITLAB_PROJECT.id, path: 'api', groupId: 11, defaultBranch: 'main' })
  gitlab.seedRepository(DEV_GITLAB_PROJECT.id, { 'README.md': '# api\n\nThe local stack\'s GitLab project (RUN-19).\n' })
  const { token, file } = devGitLabToken(dir)
  gitlab.addToken(token, { kind: 'group', targetId: 10, scopes: ['api', 'read_repository', 'write_repository'] })
  controls.start()
  return { gitlab, baseUrl: gitlab.baseUrl, tokenFile: file, certFile: tls.certFile }
}

if (import.meta.main) {
  refuseOutsideDevelopment('fake-gitlab')
  const args = process.argv.slice(2)
  const flag = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined }
  const port = Number(flag('port') ?? process.env.NEXGILE_DEV_GITLAB_PORT ?? 4111)
  const dataDir = resolve(flag('data-dir') ?? join(REPO_ROOT, 'infra', '.data'))
  const dev = startDevGitLab({ port, dataDir })
  console.log(`[fake-gitlab] API and Git on ${dev.baseUrl} (certificate ${dev.certFile})`)
  console.log(`[fake-gitlab] project ${DEV_GITLAB_PROJECT.fullPath}; its group token (api, read_repository, write_repository) is in ${dev.tokenFile}; the commands: ${dev.baseUrl}/_dev`)
  const stop = () => { dev.gitlab.stop(); process.exit(0) }
  // The root @types/node and bun-types disagree on process.on's overloads.
  const signals = process as unknown as { on(event: 'SIGTERM' | 'SIGINT', listener: () => void): void }
  signals.on('SIGTERM', stop)
  signals.on('SIGINT', stop)
}
