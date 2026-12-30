/**
 * Who may publish (RDY-5): the workflow `.github/workflows/libraries-publish.yml`, for a tag `agents-v<version>` on a commit of `main`, after a person has
 * approved the environment `libraries`. The registries ask the same with their trusted publishing. This asks it once more before anything is sent,
 * because an environment that nobody has protected lets every job through, and what is published once stays for ever.
 */
import { REPOSITORY_NAME, type Version } from './packages.ts'

export const WORKFLOW = 'libraries-publish.yml'
export const ENVIRONMENT = 'libraries'
export const tagOf = (version: Version): string => `agents-v${version.text}`

type Env = Readonly<Record<string, string | undefined>>

/** Everything that stands against it. Empty: it may go out. */
export async function whyNot(version: Version, env: Env = process.env, ask: typeof fetch = fetch): Promise<string[]> {
  if (env.GITHUB_ACTIONS !== 'true') return [`Only the workflow ${WORKFLOW} on GitHub publishes. On your machine, take --dry-run`]
  const problems: string[] = []
  const tag = tagOf(version)
  if (env.GITHUB_REPOSITORY !== REPOSITORY_NAME) problems.push(`This is ${env.GITHUB_REPOSITORY}, and only ${REPOSITORY_NAME} publishes: a fork cannot`)
  if (env.GITHUB_EVENT_NAME !== 'push' || env.GITHUB_REF !== `refs/tags/${tag}`) problems.push(`It was started for ${env.GITHUB_REF} by "${env.GITHUB_EVENT_NAME}", and only the push of the tag ${tag} publishes ${version.text}`)
  if (!env.GITHUB_WORKFLOW_REF?.startsWith(`${REPOSITORY_NAME}/.github/workflows/${WORKFLOW}@`)) problems.push(`Another workflow than ${WORKFLOW} asks`)
  // nothing is asked for a run that may not publish anyway
  if (problems.length > 0) return problems

  const about = async <T>(path: string): Promise<T> => {
    const answer = await ask(`${env.GITHUB_API_URL}/repos/${REPOSITORY_NAME}${path}`, { headers: { accept: 'application/vnd.github+json', ...(env.GH_TOKEN && { authorization: `Bearer ${env.GH_TOKEN}` }) }, signal: AbortSignal.timeout(30_000) })
    if (!answer.ok) throw new Error(`GitHub answers ${answer.status} for ${path}`)
    return (await answer.json()) as T
  }
  try {
    const { status } = await about<{ status: string }>(`/compare/main...${env.GITHUB_SHA}`)
    if (status !== 'behind' && status !== 'identical') problems.push(`The commit of ${tag} is not on main`)
    const approvals = await about<Array<{ state: string; environments: Array<{ name: string }> }>>(`/actions/runs/${env.GITHUB_RUN_ID}/approvals`)
    const own = approvals.filter(({ environments }) => environments.some(({ name }) => name === ENVIRONMENT))
    if (!own.some(({ state }) => state === 'approved') || own.some(({ state }) => state === 'rejected')) problems.push(`Nobody has approved this run. In the settings of the repository the environment "${ENVIRONMENT}" needs required reviewers`)
  } catch (error) {
    // who cannot be asked has not agreed
    problems.push(`It is not known whether somebody has approved this run: ${(error as Error).message}`)
  }
  return problems
}

/** A token of GitHub that says to a registry which workflow asks: https://docs.github.com/en/actions/reference/security/oidc */
export async function tokenOfRun(audience: string, env: Env = process.env, ask: typeof fetch = fetch): Promise<string> {
  const [address, key] = [env.ACTIONS_ID_TOKEN_REQUEST_URL, env.ACTIONS_ID_TOKEN_REQUEST_TOKEN]
  if (!address || !key) throw new Error('The job has no right to say who it is: it needs "id-token: write"')
  const url = new URL(address)
  url.searchParams.set('audience', audience)
  const answer = await ask(url, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(30_000) })
  const { value } = answer.ok ? ((await answer.json()) as { value?: string }) : {}
  if (!value) throw new Error(`GitHub gives no token for ${audience} (${answer.status})`)
  return value
}
