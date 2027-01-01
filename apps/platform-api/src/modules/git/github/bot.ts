/**
 * The App's bot account (PLT-05 step 5, for PLT-15 and RUN-03): commits and pull requests the agent makes with an
 * installation token show `<slug>[bot]` as their author. `login` is `<GITHUB_APP_SLUG>[bot]`; `userId` is the bot's
 * GitHub user id from `GET /users/<login>`, read once and kept for the process. It is asked with a token of one of the
 * App's installations: github.com would tell anybody, a GitHub Enterprise Server in private mode tells nobody without
 * one (401), and without the id a workspace gets no commit identity and so no checkout (CTL-10);
 * the commit e-mail is `<userId>+<login>@users.noreply.github.com`, the address GitHub links to the bot (GitHub Docs,
 * "Setting your commit email address": `ID+USERNAME@users.noreply.github.com`).
 */
import type { GitHubClient } from './client.ts'

export interface BotIdentity {
  login: string
  userId: number
  commitName: string
  commitEmail: string
}

export function botLoginOf(slug: string): string {
  return `${slug}[bot]`
}

/** Whether `login` is the bot's: REST calls it `<slug>[bot]`, GraphQL `<slug>`, which a person can be called too, so that one counts of a program alone. */
export function isBotLogin(login: string | null | undefined, botLogin: string | null, isProgram: boolean): boolean {
  if (!login || !botLogin) return false
  const [given, bot] = [login.toLowerCase(), botLogin.toLowerCase()]
  return given === bot || (isProgram && `${given}[bot]` === bot)
}

export function botIdentityOf(login: string, userId: number): BotIdentity {
  return { login, userId, commitName: login, commitEmail: `${userId}+${login}@users.noreply.github.com` }
}

/**
 * `botIdentity(token)` reads the bot's id once; a failed read is not kept, so the next call tries again. Throws the
 * client's errors (callers answer 503 when GitHub is unavailable).
 */
export function createBotIdentity(client: GitHubClient, slug: string): (token: string) => Promise<BotIdentity> {
  const login = botLoginOf(slug)
  let known: Promise<BotIdentity> | null = null
  return (token) => {
    known ??= client
      .request<{ id?: unknown; login?: unknown }>({ endpoint: 'users.get', path: `/users/${encodeURIComponent(login)}`, auth: { kind: 'token', token } })
      .then((res) => {
        const id = res.data?.id
        if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) throw new Error(`GitHub answered GET /users/${login} without a user id`)
        return botIdentityOf(login, id)
      })
      .catch((err: unknown) => {
        known = null
        throw err
      })
    return known
  }
}
