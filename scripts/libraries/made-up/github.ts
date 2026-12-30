/**
 * What the registries and the command ask GitHub (RDY-5): a token that says which workflow asks, and who has approved it. A token is good only
 * when it was given out here, for this audience, and holds what the run is: https://docs.github.com/en/actions/reference/security/oidc
 */
import { REPOSITORY_NAME } from '../packages.ts'

export interface RunOnGitHub {
  repository: string
  /** `refs/tags/agents-v1.8.0`. */
  ref: string
  workflow: string
  /** Of the job. A job without one has no such claim. */
  environment?: string
  sha: string
  id: string
  /** Who has let the job go on, as GitHub tells it. */
  approvals: Array<{ state: 'approved' | 'rejected'; environments: Array<{ name: string }>; user: { login: string } }>
  /** The commit is one of `main`. */
  isOnMain: boolean
}
export const goodRun = (version: string, more: Partial<RunOnGitHub> = {}): RunOnGitHub => ({
  repository: REPOSITORY_NAME, ref: `refs/tags/agents-v${version}`, workflow: 'libraries-publish.yml', environment: 'libraries', sha: '5'.repeat(40), id: '4711',
  approvals: [{ state: 'approved', environments: [{ name: 'libraries' }], user: { login: 'owner-of-acme' } }], isOnMain: true, ...more,
})

export interface Claims { aud: string; repository: string; ref: string; workflow_ref: string; environment?: string; repository_visibility: string; exp: number }

export class MadeUpGitHub {
  readonly requestToken = `request-${crypto.randomUUID()}`
  private readonly given = new Map<string, Claims>()
  constructor(public run: RunOnGitHub) {}

  /** The claims of a token that was given out for this audience, or null. */
  claimsOf(token: string, audience: string): Claims | null {
    const claims = this.given.get(token)
    return claims?.aud === audience && claims.exp > Date.now() / 1000 ? claims : null
  }

  answer(request: Request, path: string): Response | null {
    const { run } = this
    if (path === '/token') {
      if (request.headers.get('authorization')?.toLowerCase() !== `bearer ${this.requestToken}`) return Response.json({ message: 'no such run' }, { status: 401 })
      const claims: Claims = { aud: new URL(request.url).searchParams.get('audience') ?? `https://github.com/${run.repository.split('/')[0]}`, repository: run.repository, ref: run.ref, workflow_ref: `${run.repository}/.github/workflows/${run.workflow}@${run.ref}`, ...(run.environment !== undefined && { environment: run.environment }), repository_visibility: 'public', exp: Math.floor(Date.now() / 1000) + 300 }
      const part = (value: unknown): string => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url')
      const token = `${part({ alg: 'RS256', typ: 'JWT' })}.${part(claims)}.${part(crypto.randomUUID())}`
      this.given.set(token, claims)
      return Response.json({ count: 1, value: token })
    }
    const at = `/api/repos/${run.repository}`
    if (path === `${at}/actions/runs/${run.id}/approvals`) return Response.json(run.approvals)
    if (path === `${at}/compare/main...${run.sha}`) return Response.json({ status: run.isOnMain ? 'behind' : 'diverged' })
    return path.startsWith('/api/') ? Response.json({ message: 'Not Found' }, { status: 404 }) : null
  }

  /** What GitHub puts into the environment of a job with `id-token: write`. */
  environment(address: string): Record<string, string> {
    const { repository, ref, workflow, sha, id } = this.run
    return {
      CI: 'true', GITHUB_ACTIONS: 'true', GITHUB_API_URL: `${address}/github/api`, GITHUB_REPOSITORY: repository, GITHUB_REF: ref, GITHUB_EVENT_NAME: ref.startsWith('refs/tags/') ? 'push' : 'workflow_dispatch', GITHUB_SHA: sha, GITHUB_RUN_ID: id,
      GITHUB_WORKFLOW_REF: `${repository}/.github/workflows/${workflow}@${ref}`, ACTIONS_ID_TOKEN_REQUEST_URL: `${address}/github/token?`, ACTIONS_ID_TOKEN_REQUEST_TOKEN: this.requestToken,
    }
  }
}

/** What each registry was told about whom to trust: https://docs.npmjs.com/trusted-publishers, https://docs.pypi.org/trusted-publishers/ */
export function isTrusted(claims: Claims | null): boolean {
  return claims !== null && claims.repository === REPOSITORY_NAME && claims.workflow_ref.startsWith(`${REPOSITORY_NAME}/.github/workflows/libraries-publish.yml@`) && claims.environment === 'libraries'
}
