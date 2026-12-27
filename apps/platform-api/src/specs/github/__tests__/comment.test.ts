/**
 * SPC-12 step 6: the PR comment's body (titles escaped so customer text cannot add markup) and the one marker comment
 * per pull request, found again, edited, never added twice, against OPS-01's fake GitHub.
 */
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { GitHubClient } from '../../../modules/git/github/client.ts'
import { signAppJwt } from '../../../../../../infra/dev/fake-github/keys.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { MARKER, commentBody, escapeMarkdown, findMarkerComment, writeMarkerComment } from '../comment.ts'

setDefaultTimeout(30_000)

describe('escapeMarkdown', () => {
  it('leaves plain words alone', () => {
    expect(escapeMarkdown('Lock the account after 5 failed sign ins')).toBe('Lock the account after 5 failed sign ins')
  })

  it('escapes links, images, emphasis, code and headings', () => {
    expect(escapeMarkdown('[click](https://evil.test)')).toBe('\\[click\\]\\(https://evil\\.test\\)')
    expect(escapeMarkdown('![x](https://evil.test/a.png)')).toBe('\\!\\[x\\]\\(https://evil\\.test/a\\.png\\)')
    expect(escapeMarkdown('*bold* _it_ `code` # h ~~s~~ | t')).toBe('\\*bold\\* \\_it\\_ \\`code\\` \\# h \\~\\~s\\~\\~ \\| t')
  })

  it('escapes HTML and entities, so no tag or comment can be opened', () => {
    expect(escapeMarkdown('<img src=x onerror=alert(1)> &amp; <!-- c -->')).toBe('&lt;img src=x onerror=alert\\(1\\)\\> &amp;amp; &lt;\\!\\-\\- c \\-\\-\\>')
    expect(escapeMarkdown('<!-- nexgile-specs-links -->')).not.toContain('<!--')
  })

  it('breaks @-mentions and keeps the text on one line', () => {
    expect(escapeMarkdown('ping @acme/admins\nnow')).toBe('ping @​acme/admins now')
    expect(escapeMarkdown('a\r\n\tb')).toBe('a b')
  })

  it('cuts a long title', () => {
    expect(escapeMarkdown('a'.repeat(2000))).toHaveLength(600)
  })
})

describe('commentBody', () => {
  const items = [
    { key: 'NEX-12', title: 'Lock the account', url: 'https://app.test/o/acme/specs/NEX/items/NEX-12' },
    { key: 'NEX-40', title: '[x](https://evil.test) @here', url: 'https://app.test/o/acme/specs/NEX/items/NEX-40' },
  ]

  it('starts with the marker and lists each item as a link to its page with its title escaped', () => {
    const body = commentBody(items, [])
    expect(body.startsWith(`${MARKER}\n`)).toBe(true)
    expect(body).toContain('- [NEX-12](https://app.test/o/acme/specs/NEX/items/NEX-12) Lock the account')
    expect(body).toContain('- [NEX-40](https://app.test/o/acme/specs/NEX/items/NEX-40) \\[x\\]\\(https://evil\\.test\\) @​here')
    // only the item links are links
    expect(body.match(/\]\(/g)).toHaveLength(2)
    expect(body).not.toContain('beyond')
  })

  it('says when no item is linked any more', () => {
    expect(commentBody([], [])).toContain('No work items are linked to this pull request now.')
    expect(commentBody([], [], 'merge request')).toContain('No work items are linked to this merge request now.')
  })

  it('names the keys beyond the limit', () => {
    expect(commentBody(items, ['NEX-90', 'NEX-91'])).toContain('(20 at most): NEX\\-90, NEX\\-91.')
  })
})

describe('the marker comment on the fake GitHub', () => {
  let gh: FakeGitHub
  let client: GitHubClient
  let token: string
  let readOnlyToken: string
  const repo = 'acme-dev/specs-demo'

  const tokenFor = async (installation: number, permissions?: Record<string, string>) => {
    const jwt = signAppJwt(gh.privateKeyPem, { iss: gh.appId }, Math.floor(Date.now() / 1000))
    const res = await fetch(`${gh.apiUrl}/app/installations/${installation}/access_tokens`, {
      method: 'POST',
      headers: { authorization: `Bearer ${jwt}`, accept: 'application/vnd.github+json', 'content-type': 'application/json' },
      body: JSON.stringify(permissions ? { permissions } : {}),
    })
    return ((await res.json()) as { token: string }).token
  }
  const open = async (title: string) => {
    const res = await fetch(`${gh.apiUrl}/_dev/pulls/${repo}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title, head: `b-${Bun.randomUUIDv7()}` }) })
    return ((await res.json()) as { number: number }).number
  }
  const commentsOf = (n: number) => gh.state.pull(repo, n)!.comments

  beforeAll(async () => {
    gh = await startFakeGitHub({ port: 0 })
    client = new GitHubClient({ apiUrl: gh.apiUrl, webUrl: gh.webUrl })
    token = await tokenFor(1001)
    readOnlyToken = await tokenFor(1001, { pull_requests: 'read', metadata: 'read' })
  })
  afterAll(async () => {
    await gh.stop()
  })

  it('adds the comment once, edits it when the links change, and leaves it when nothing changed', async () => {
    const n = await open('NEX-12 comment')
    const bot = gh.state.botLogin
    const first = commentBody([{ key: 'NEX-12', title: 'One', url: 'https://app.test/i/1' }], [])
    expect(await writeMarkerComment(client, token, repo, n, first, bot)).toBe('created')
    expect(await writeMarkerComment(client, token, repo, n, first, bot)).toBe('unchanged')
    const second = commentBody([{ key: 'NEX-12', title: 'One', url: 'https://app.test/i/1' }, { key: 'NEX-13', title: 'Two', url: 'https://app.test/i/2' }], [])
    expect(await writeMarkerComment(client, token, repo, n, second, bot)).toBe('edited')
    expect(commentsOf(n)).toHaveLength(1)
    expect(commentsOf(n)[0]!.body).toBe(second)
    expect(commentsOf(n)[0]!.author).toBe(bot)
  })

  it('edits the old comment to say no item is linked, and adds none when there is no comment', async () => {
    const n = await open('no links')
    const bot = gh.state.botLogin
    expect(await writeMarkerComment(client, token, repo, n, commentBody([], []), bot, false)).toBe('unchanged')
    expect(commentsOf(n)).toHaveLength(0)
    await writeMarkerComment(client, token, repo, n, commentBody([{ key: 'NEX-1', title: 'x', url: 'https://app.test/i/1' }], []), bot)
    expect(await writeMarkerComment(client, token, repo, n, commentBody([], []), bot, false)).toBe('edited')
    expect(commentsOf(n)).toHaveLength(1)
    expect(commentsOf(n)[0]!.body).toContain('No work items are linked')
  })

  it("never takes a person's comment that starts with the marker for its own", async () => {
    const n = await open('copied marker')
    commentsOf(n).push({ id: gh.state.id(), author: 'acme-owner', body: `${MARKER}\nquoted by a person`, createdAt: new Date().toISOString() })
    expect(await findMarkerComment(client, token, repo, n, gh.state.botLogin)).toBeNull()
    expect(await writeMarkerComment(client, token, repo, n, commentBody([], []).replace('No work', 'Some'), gh.state.botLogin)).toBe('created')
    expect(commentsOf(n).map((c) => c.author)).toEqual(['acme-owner', gh.state.botLogin])
    expect(commentsOf(n)[0]!.body).toContain('quoted by a person')
  })

  it('finds its comment past the first page of comments', async () => {
    const n = await open('busy pull request')
    for (let i = 0; i < 150; i++) commentsOf(n).push({ id: gh.state.id(), author: 'acme-owner', body: `comment ${i}`, createdAt: new Date().toISOString() })
    commentsOf(n).push({ id: gh.state.id(), author: gh.state.botLogin, body: `${MARKER}\nold`, createdAt: new Date().toISOString() })
    expect((await findMarkerComment(client, token, repo, n, gh.state.botLogin))?.body).toBe(`${MARKER}\nold`)
    expect(await writeMarkerComment(client, token, repo, n, `${MARKER}\nnew`, gh.state.botLogin)).toBe('edited')
    expect(commentsOf(n)).toHaveLength(151)
  })

  it('fails with 403 when the token has no pull requests write', async () => {
    const n = await open('read only')
    const err = await writeMarkerComment(client, readOnlyToken, repo, n, commentBody([{ key: 'NEX-1', title: 'x', url: 'https://app.test/i/1' }], []), gh.state.botLogin).catch((e: unknown) => e)
    expect((err as { status?: number }).status).toBe(403)
    expect(commentsOf(n)).toHaveLength(0)
  })
})
