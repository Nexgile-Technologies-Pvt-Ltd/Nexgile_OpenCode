/**
 * PLT-05 step 5: the App's bot identity (`<slug>[bot]`, its user id from `GET /users/<login>`, asked with an installation's token, the
 * `<id>+<login>@users.noreply.github.com` commit address), read once; a failed read is tried again next time.
 */
import { describe, expect, test } from 'bun:test'
import { GitHubClient, GitHubRequestError } from './client.ts'
import { botIdentityOf, botLoginOf, createBotIdentity } from './bot.ts'

function scripted(answers: Array<() => Response>) {
  const urls: string[] = []
  const auth: Array<string | undefined> = []
  let i = 0
  const fetchImpl = (async (input: URL | string, init?: RequestInit) => {
    urls.push(String(input))
    auth.push((init?.headers as Record<string, string>).authorization)
    return answers[Math.min(i++, answers.length - 1)]!()
  }) as unknown as typeof fetch
  return { urls, auth, client: new GitHubClient({ apiUrl: 'https://api.github.test', webUrl: 'https://github.test', fetch: fetchImpl }) }
}

describe('bot identity', () => {
  test('login, name and the noreply address', () => {
    expect(botLoginOf('nexgile')).toBe('nexgile[bot]')
    expect(botIdentityOf('nexgile[bot]', 123456)).toEqual({ login: 'nexgile[bot]', userId: 123456, commitName: 'nexgile[bot]', commitEmail: '123456+nexgile[bot]@users.noreply.github.com' })
  })

  test('read once, with the token of an installation, and kept', async () => {
    const s = scripted([() => Response.json({ login: 'nexgile[bot]', id: 41898282, type: 'Bot' })])
    const bot = createBotIdentity(s.client, 'nexgile')
    const [a, b] = await Promise.all([bot('ghs_one'), bot('ghs_two')])
    expect(await bot('ghs_three')).toEqual(a)
    expect(b).toEqual(a)
    expect(a.commitEmail).toBe('41898282+nexgile[bot]@users.noreply.github.com')
    expect(s.urls).toEqual(['https://api.github.test/users/nexgile%5Bbot%5D'])
    expect(s.auth).toEqual(['token ghs_one'])
  })

  test('a failed read or an answer without an id is not kept: the next call reads again', async () => {
    const s = scripted([() => new Response('{}', { status: 503 }), () => Response.json({ login: 'x[bot]' }), () => Response.json({ id: -1 }), () => Response.json({ id: 7 })])
    const bot = createBotIdentity(s.client, 'x')
    expect(await bot('ghs_one').catch((e) => e)).toBeInstanceOf(GitHubRequestError)
    expect((await bot('ghs_one').catch((e) => e)).message).toContain('without a user id')
    expect((await bot('ghs_one').catch((e) => e)).message).toContain('without a user id')
    expect((await bot('ghs_one')).userId).toBe(7)
    expect(s.urls.length).toBe(4)
  })
})
