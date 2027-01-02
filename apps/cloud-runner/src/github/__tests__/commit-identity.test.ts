/** In whose name a checkout that is not GitHub's commits (`commit-identity.ts`): what the host says, and what holds while it says nothing. */
import { describe, expect, test } from 'bun:test'
import type { RunnerRepository } from '@nexgile/platform-client/internal'
import { commitIdentityOf } from '../commit-identity.ts'

const TOKEN = 'tok-of-the-connection' // gitleaks:allow: a test value, not a secret (OPS-05)

/** One connection of the kind `provider`; each question to its host gets the next of `answers`. */
function world(provider: 'gitlab' | 'azure_devops' | 'bitbucket' | 'generic', answers: unknown[], username = 'nexgile') {
  const entry = { provider, token: TOKEN, username, webBase: 'https://code.contoso.test/it', webUrl: 'https://code.contoso.test:8443/it', apiBase: provider === 'generic' ? null : 'https://code.contoso.test/it/api' }
  let asked = 0
  const next = async () => {
    const answer = answers[asked++]
    if (answer instanceof Error || answer === undefined) throw answer ?? new Error('asked too often')
    return answer as never
  }
  const identityOf = commitIdentityOf({
    hostTokens: { forRepository: async (host: string) => (host === 'code.contoso.test:8443' ? { ok: true, entry } : { ok: false, code: 'not_connected', message: 'no' }) as never },
    gitLab: { currentUser: next },
    azureDevOps: { currentUser: next },
    bitbucket: { request: next } as never,
  })
  const repo = { id: 'r', fullName: 'it/shop', cloneUrl: 'https://code.contoso.test:8443/it/shop.git', defaultBranch: 'main', mountPath: '/data/workspace/it/shop', provider } as RunnerRepository
  return { identityOf: () => identityOf(repo), elsewhere: () => identityOf({ ...repo, cloneUrl: 'https://other.contoso.test/it/shop.git' }), asked: () => asked }
}
const AWAY = new Error('unreachable')
const GUESS = { name: 'Nexgile Cloud', email: 'nexgile@noreply.code.contoso.test', isGuess: true }

describe('commitIdentityOf', () => {
  test('the account that the host names, asked once; without an address the one of the host for it', async () => {
    const gitLab = world('gitlab', [{ username: 'project_7_bot', name: 'Shop bot', email: null }])
    for (let i = 0; i < 2; i++) expect(await gitLab.identityOf()).toEqual({ name: 'Shop bot', email: 'project_7_bot@noreply.code.contoso.test' })
    expect(gitLab.asked()).toBe(1)
    expect(await world('azure_devops', [{ id: '42', login: 'bot@contoso.test', name: 'Build bot', email: 'bot@contoso.test' }]).identityOf()).toEqual({ name: 'Build bot', email: 'bot@contoso.test' })
    expect(await world('azure_devops', [{ id: '42', login: 'x', name: 'App', email: null }]).identityOf()).toEqual({ name: 'App', email: '42@noreply.code.contoso.test' })
    expect(await world('bitbucket', [{ json: { values: [{ name: 'ada', displayName: 'Ada', emailAddress: 'ada@contoso.test' }] } }], 'ada').identityOf()).toEqual({ name: 'Ada', email: 'ada@contoso.test' })
  })

  test.each(['gitlab', 'azure_devops', 'bitbucket'] as const)('%s does not answer: a guess that says so, and the next time it is asked again', async (provider) => {
    const answer = { gitlab: { username: 'bot', name: 'Bot', email: 'bot@contoso.test' }, azure_devops: { id: '1', login: 'bot', name: 'Bot', email: 'bot@contoso.test' }, bitbucket: { json: { values: [{ name: 'nexgile', displayName: 'Bot', emailAddress: 'bot@contoso.test' }] } } }[provider]
    const host = world(provider, [AWAY, AWAY, answer])
    expect(await host.identityOf()).toEqual(GUESS)
    expect(await host.identityOf()).toEqual(GUESS)
    expect(await host.identityOf()).toEqual({ name: 'Bot', email: 'bot@contoso.test' })
    expect(host.asked()).toBe(3)
  })

  test('a plain Git server and an access token of Bitbucket have no account to ask for: nothing is asked, and it is no guess', async () => {
    for (const host of [world('generic', []), world('bitbucket', [], 'x-token-auth')]) {
      expect((await host.identityOf())!.isGuess).toBeUndefined()
      expect(host.asked()).toBe(0)
    }
  })

  test('no access to the repository: no identity', async () => {
    expect(await world('gitlab', []).elsewhere()).toBeNull()
  })
})
