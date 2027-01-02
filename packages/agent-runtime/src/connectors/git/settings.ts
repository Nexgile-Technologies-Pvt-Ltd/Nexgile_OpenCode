/**
 * The settings of a connection of the kind `git` (TOL-5, docs/agents/repositories.md): which server it is, which repositories agents may work in, how
 * the branches begin that they may push, and which files no push of theirs may change. The token is no part of them, and no box ever has it.
 */
import { z } from 'zod'
import { CONTENT_SHAPES, type ContentShape } from '../../contracts/index.ts'
import { branchProblem, repositoryProblem } from '../../git/index.ts'
import type { HttpSettings } from '../http/settings.ts'
import type { SignInSettings } from '../http/sign-ins/index.ts'
import { addressSchema, AuthoritySchema, encryptionProblem, line, PerDaySchema, problemIn, TlsSchema } from '../settings.ts'

export const GIT_SERVERS = ['github', 'gitlab', 'bitbucket', 'bitbucket_server', 'azure_devops', 'other'] as const
export type GitServer = (typeof GIT_SERVERS)[number]
/** What a person knows it by. */
export const NAME_OF_SERVER: Readonly<Record<GitServer, string>> = { github: 'GitHub', gitlab: 'GitLab', bitbucket: 'Bitbucket Cloud', bitbucket_server: 'Bitbucket Data Center', azure_devops: 'Azure DevOps', other: 'The Git server' }
/** Where it is when the settings name no address. The others belong to a company, or have its name in the address. */
const USUAL_URL: Partial<Record<GitServer, string>> = { github: 'https://github.com', gitlab: 'https://gitlab.com', bitbucket: 'https://bitbucket.org' }
const EXAMPLES: Partial<Record<GitServer, string>> = { azure_devops: 'https://dev.azure.com/acme', bitbucket_server: 'https://bitbucket.acme.example' }

export const USUAL_BRANCHES = 'agent/'
/** Without `never`: files that a server runs by itself, with secrets of its own, and those that say who has to look at a change. */
export const USUALLY_NEVER: readonly string[] = [
  '.github/workflows/', '.github/actions/', '.gitlab-ci.yml', '.gitlab/ci/', 'bitbucket-pipelines.yml', 'azure-pipelines*.yml', '.azure-pipelines/', '.circleci/', 'Jenkinsfile', '.woodpecker/', '.drone.yml', 'CODEOWNERS',
]
/** Without `hide`, a push with one of these in it is refused, whatever the rules of the area say: a repository keeps for good what was once in it. */
export const USUALLY_NOT_IN_CODE: readonly ContentShape[] = ['card', 'iban', 'us_ssn', 'secret']
/** What stands behind the name of an agent in its commits. Nobody has it, and no mail can go there. */
export const USUAL_AUTHOR_EMAIL = 'agent@runtime.invalid'

const MOST_REPOSITORIES = 500
/** Of a name, and of `acme/*`. */
const nameProblem = (value: string): string | null => repositoryProblem(value.replace(/^\*$|\/\*$/, '') || 'all')

export const GitSettingsSchema = z
  .strictObject({
    server: z.enum(GIT_SERVERS),
    /** Only for a server of the company, and for Azure DevOps, where the name of the company stands in it. */
    url: addressSchema('https://git.acme.example').refine((value) => !value.includes('?'), 'Leave out "?" and what comes after it.').optional(),
    /** Agents work in these and see no other one: `acme/shop`, or `acme/*` for all of an owner. */
    repositories: z
      .array(z.string().max(500).superRefine((value, ctx) => {
        const problem = nameProblem(value)
        if (problem !== null) ctx.addIssue({ code: 'custom', message: problem })
      }))
      .min(1, 'Name at least one repository, such as "acme/shop", or "acme/*" for all of an owner.')
      .max(MOST_REPOSITORIES)
      .refine((all) => new Set(all.map((one) => one.toLowerCase())).size === all.length, 'A name stands here twice.'),
    /** Every branch that an agent pushes begins like this. The main branch never does, and is refused all the same. */
    branches: z
      .string()
      .max(100)
      .refine((value) => /[/_.-]$/.test(value) && branchProblem(`${value}x`) === null, 'Write how the branches of agents begin, with a sign at the end that ends the word: "agent/".')
      .meta({ usual: USUAL_BRANCHES })
      .optional(),
    /** Files that no push of an agent changes, as in a .gitignore. Without it, those that a server runs by itself. [] for none. */
    never: z.array(z.string().min(1).max(300).refine((value) => !value.startsWith('!') && !/[\p{Cc}\\]/u.test(value), 'Write the file or the folder as in a .gitignore: "*.pem", "infra/" or "/build.gradle".')).max(200).optional(),
    /** What a push never holds. Without it, card numbers, bank accounts, numbers of the US social security and keys. */
    hide: z.array(z.enum(CONTENT_SHAPES)).max(CONTENT_SHAPES.length).optional(),
    /** Behind the name of the agent in its commits. A server shows the account to which it belongs. */
    author_email: z.email('Write an email address, such as "agents@acme.example".').max(200).optional(),
    /**
     * `token`: an access token of the server. `basic`: the name of an account and its password or token. `app`: an app of GitHub that the company has
     * installed; the secret is its private key, and each access holds for an hour. `none`: the repositories are open to everybody, and nothing is pushed.
     */
    sign_in: z
      .union([
        z.enum(['token', 'none']),
        z.strictObject({ basic: z.strictObject({ user: line.refine((name) => !name.includes(':'), 'A name with ":" cannot be sent.') }) }),
        z.strictObject({ app: z.strictObject({ app_id: z.string().regex(/^[A-Za-z0-9._-]{1,60}$/, 'Write the number or the client id of the app, as its page shows it.'), installation_id: z.string().regex(/^\d{1,20}$/, 'Write the number at the end of the address of the installation.') }) }),
      ], { error: 'Say how the Runtime signs in: token, none, { basic: { user: ... } }, or for GitHub { app: { app_id: ..., installation_id: ... } }.' })
      .meta({ usual: 'token' })
      .optional(),
    tls: TlsSchema.optional(),
    ca: AuthoritySchema.optional(),
    /** Calls at the same time. The others wait. */
    at_once: z.int().min(1).max(200).optional(),
    /** Calls that begin within one second. Without it, as many as there are. */
    per_second: z.int().min(1).max(1000).optional(),
    /** Calls of the Runtime in a day at most. */
    per_day: PerDaySchema.optional(),
  })
  .superRefine(({ server, url, tls, repositories, sign_in: signIn }, ctx) => {
    const issue = (path: Array<string | number>, message: string) => ctx.addIssue({ code: 'custom', message, path })
    if (url === undefined && USUAL_URL[server] === undefined) issue(['url'], `Write the address of the server${EXAMPLES[server] ? `, such as "${EXAMPLES[server]}"` : ''}.`)
    const problem = url === undefined ? null : encryptionProblem(url, tls)
    if (problem !== null) issue(['url'], problem)
    if (typeof signIn === 'object' && 'app' in signIn && server !== 'github') issue(['sign_in'], 'Only GitHub has apps that sign in like this.')
    // one without a mistake of its own that this server would not know
    const short = [...repositories.entries()].filter(([, one]) => one !== '*' && one.split('/').length !== 2 && nameProblem(one) === null)
    if (server === 'azure_devops') for (const [at] of short) issue(['repositories', at], 'In Azure DevOps a repository is named with its project: "Shop/web", or "Shop/*".')
    if (server === 'github' || server === 'bitbucket' || server === 'bitbucket_server') for (const [at] of short) issue(['repositories', at], 'Write the owner and the name: "acme/shop", or "acme/*" for all of an owner.')
  })
export type GitSettings = z.infer<typeof GitSettingsSchema>

/** The same for the way over HTTP: where its programming interface is and how that takes the secret, and beside it where the repositories are. */
export type GitWay = Omit<GitSettings, 'url' | 'sign_in'> & Pick<SignInSettings, 'url' | 'sign_in'> & { site: string; ofRepositories: Pick<SignInSettings, 'url' | 'sign_in'> }

type Ways = Record<'api' | 'git', SignInSettings['sign_in']>
const basic = (user: string): HttpSettings['sign_in'] => ({ basic: { user } })
/** How each server takes a token: at its programming interface, and for a repository over HTTPS. */
const TOKEN_OF: Readonly<Record<GitServer, Ways>> = {
  // https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation
  github: { api: 'bearer', git: basic('x-access-token') },
  // https://docs.gitlab.com/topics/git/clone/#clone-using-a-token
  gitlab: { api: 'bearer', git: basic('oauth2') },
  // https://support.atlassian.com/bitbucket-cloud/docs/using-access-tokens/
  bitbucket: { api: 'bearer', git: basic('x-token-auth') },
  // https://confluence.atlassian.com/bitbucketserver/http-access-tokens-939515499.html
  bitbucket_server: { api: 'bearer', git: 'bearer' },
  // https://learn.microsoft.com/azure/devops/organizations/accounts/use-personal-access-tokens-to-authenticate
  azure_devops: { api: basic('agent'), git: basic('agent') },
  other: { api: 'bearer', git: 'bearer' },
}

/** Where the programming interface of a server is. The one of `other` is nowhere. */
function apiOf(server: GitServer, site: string): string {
  if (server === 'github') {
    const { hostname, protocol } = new URL(site)
    // https://docs.github.com/en/enterprise-cloud@latest/admin/data-residency
    if (hostname === 'github.com' || hostname.endsWith('.ghe.com')) return `${protocol}//api.${hostname}`
    return `${site}/api/v3`
  }
  if (server === 'gitlab') return `${site}/api/v4`
  if (server === 'bitbucket') return site === USUAL_URL.bitbucket ? 'https://api.bitbucket.org/2.0' : `${site}/2.0`
  if (server === 'bitbucket_server') return `${site}/rest`
  return site
}

function waysOf({ server, sign_in: signIn = 'token' }: Pick<GitSettings, 'server' | 'sign_in'>, api: string): Ways {
  if (signIn === 'none') return { api: 'none', git: 'none' }
  if (signIn === 'token') return TOKEN_OF[server]
  if ('basic' in signIn) {
    // an API token of Atlassian goes with the address of its person to the one side, and with a name for all to the other
    // https://support.atlassian.com/bitbucket-cloud/docs/using-api-tokens/
    return { api: signIn, git: server === 'bitbucket' ? basic('x-bitbucket-api-token-auth') : signIn }
  }
  const { app_id, installation_id } = signIn.app
  const oauth = { token_url: `${api}/app/installations/${installation_id}/access_tokens`, client_id: app_id, signed: { as: 'bearer' as const, algorithm: 'RS256' as const, seconds: 540, answer: { token: 'token', ends_at: 'expires_at' } } }
  return { api: { oauth }, git: { oauth: { ...oauth, as_user: 'x-access-token' } } }
}

export const siteOf = ({ server, url }: Pick<GitSettings, 'server' | 'url'>): string => (url ?? USUAL_URL[server] ?? '').replace(/\/+$/, '')

export function gitWayOf({ url, sign_in: signIn, ...settings }: GitSettings): GitWay {
  const site = siteOf({ server: settings.server, url })
  const api = apiOf(settings.server, site)
  const ways = waysOf({ server: settings.server, sign_in: signIn }, api)
  return { ...settings, site, url: api, sign_in: ways.api, ofRepositories: { url: site, sign_in: ways.git } }
}
export const GitWaySchema: z.ZodType<GitWay> = GitSettingsSchema.transform(gitWayOf)

/** What a person has to repair in the settings, or null. */
export const gitSettingsProblem = (settings: unknown): string | null => problemIn(GitSettingsSchema, settings)
