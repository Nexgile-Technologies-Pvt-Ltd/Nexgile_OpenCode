/**
 * SAG-09 step 6's pure parts of the citations: a code link (only to an http(s) host, at the commit the turn read when
 * it is a full commit id, else the default branch; every path part encoded) and cutting text to the schemas' lengths.
 */
import { describe, expect, test } from 'bun:test'
import { CODE_RELEASES_OPENED_MAX, type AgentChatCodeRead, type AgentChatOpenedRelease } from '@nexgile/platform-client'
import { citedRelease, citedRepository, codeUrl } from '../citations.ts'
import { fitText } from '../../fit-text.ts'
import { withRelease } from '../code-read.ts'

const repo = { provider: 'github' as const, fullName: 'acme/app', htmlUrl: 'https://github.com/acme/app', defaultBranch: 'main' }
const COMMIT = '0123456789abcdef0123456789abcdef01234567'

describe('codeUrl', () => {
  test('the file at the commit the turn read, with its line', () => {
    expect(codeUrl(repo, 'src/login.ts', 42, COMMIT)).toBe(`https://github.com/acme/app/blob/${COMMIT}/src/login.ts#L42`)
  })

  test('without a commit (or with something that is not one): the default branch, else HEAD', () => {
    expect(codeUrl(repo, 'README.md', null, null)).toBe('https://github.com/acme/app/blob/main/README.md')
    expect(codeUrl(repo, 'README.md', null, 'main; rm -rf /')).toBe('https://github.com/acme/app/blob/main/README.md')
    expect(codeUrl({ ...repo, defaultBranch: null }, 'README.md', 3, null)).toBe('https://github.com/acme/app/blob/HEAD/README.md?plain=1#L3')
  })

  test('path parts are encoded; a trailing slash of the host address is dropped', () => {
    expect(codeUrl({ ...repo, htmlUrl: 'https://github.com/acme/app/' }, 'docs/a b/#x?.md', 1, null)).toBe('https://github.com/acme/app/blob/main/docs/a%20b/%23x%3F.md?plain=1#L1')
    expect(codeUrl({ ...repo, defaultBranch: 'release/1.0' }, 'a.ts', null, null)).toBe('https://github.com/acme/app/blob/release/1.0/a.ts')
  })

  test('a file of an imported database opens in the web app, its path in the query (DBR-1.2)', () => {
    const imported = { fullName: 'database/shop', htmlUrl: 'https://app.test/o/acme/specs/NC/database/7', defaultBranch: 'main', provider: 'import' as const }
    expect(codeUrl(imported, 'sales/a b&c.sql', 4, COMMIT)).toBe(`https://app.test/o/acme/specs/NC/database/7?file=sales%2Fa+b%26c.sql&commit=${COMMIT}#L4`)
    expect(codeUrl(imported, 'sales/orders.sql', null, null)).toBe('https://app.test/o/acme/specs/NC/database/7?file=sales%2Forders.sql')
  })

  test("the export of a platform opens as a file, without a line: a citation names a line of its words (DBR-9)", () => {
    expect(codeUrl(repo, 'crm/Purchasing_1_2_0_5.zip', 13, COMMIT)).toBe(`https://github.com/acme/app/blob/${COMMIT}/crm/Purchasing_1_2_0_5.zip`)
    expect(codeUrl(repo, 'sap/data/t169g.tabu.json', 6, COMMIT)).toBe(`https://github.com/acme/app/blob/${COMMIT}/sap/data/t169g.tabu.json`)
    expect(codeUrl(repo, 'now/sys_remote_update_set_buying.xml', 5, COMMIT)).toBe(`https://github.com/acme/app/blob/${COMMIT}/now/sys_remote_update_set_buying.xml`)
    expect(codeUrl(repo, 'mapper/OrderDao.xml', 5, COMMIT)).toBe(`https://github.com/acme/app/blob/${COMMIT}/mapper/OrderDao.xml#L5`)
  })

  test('only http(s) repositories; too long a link is none', () => {
    expect(codeUrl({ ...repo, htmlUrl: 'javascript:alert(1)' }, 'a.ts', 1, null)).toBeNull()
    expect(codeUrl({ ...repo, htmlUrl: 'file:///etc' }, 'a.ts', 1, null)).toBeNull()
    expect(codeUrl({ ...repo, htmlUrl: 'not a url' }, 'a.ts', 1, null)).toBeNull()
    expect(codeUrl(repo, 'a/'.repeat(1100) + 'b.ts', 1, null)).toBeNull()
  })
})

describe("RPO-2: GitLab's repositories", () => {
  test("a file's page is under /-/", () => {
    const gitlab = { provider: 'gitlab' as const, fullName: 'acme/platform/api', htmlUrl: 'https://gitlab.example.test/acme/platform/api', defaultBranch: 'main' }
    expect(codeUrl(gitlab, 'src/login.ts', 42, COMMIT)).toBe(`https://gitlab.example.test/acme/platform/api/-/blob/${COMMIT}/src/login.ts#L42`)
  })

  test('a marker names the longest connected repository it begins with; none: null', () => {
    const connected = new Map(['acme/app', 'acme/app/web', 'acme/platform/api', 'tools'].map((name) => [name, name]))
    const cited = (text: string) => {
      const [owner, name, ...rest] = text.split('/')
      return citedRepository(connected, { repository: `${owner}/${name}`, path: rest.join('/') })
    }
    expect(cited('Acme/App/src/a.ts')).toEqual({ repository: 'acme/app', path: 'src/a.ts' })
    expect(cited('acme/app/web/src/a.ts')).toEqual({ repository: 'acme/app/web', path: 'src/a.ts' })
    // the repository itself is no file: the shorter one has a folder of that name
    expect(cited('acme/app/web')).toEqual({ repository: 'acme/app', path: 'web' })
    expect(cited('acme/platform/api/README.md')).toEqual({ repository: 'acme/platform/api', path: 'README.md' })
    // a server without groups
    expect(cited('tools/src/a.ts')).toEqual({ repository: 'tools', path: 'src/a.ts' })
    expect(cited('acme/platform/apix/README.md')).toBeNull()
    expect(cited('acme/other/README.md')).toBeNull()
  })
})

describe("RPO-10: the code of a release", () => {
  const opened = (name: string, over: Partial<AgentChatOpenedRelease> = {}): AgentChatOpenedRelease => ({
    releaseId: `r-${name}`,
    release: 'Release 5',
    repositoryId: 'shop',
    fullName: name.split('@')[0]!,
    name,
    state: 'open',
    step: null,
    commit: COMMIT,
    error: null,
    ...over,
  })

  test('a marker names the release an answer opened and the file in it, and nothing else', () => {
    const connected = new Map(['acme/shop', 'acme/platform/api'].map((name) => [name, name]))
    const releases = new Map(['acme/shop@v5.0.3', 'acme/platform/api@release-5', 'acme/gone@v5'].map((name) => [name, opened(name)]))
    const cited = (text: string) => {
      const [owner, name, ...rest] = text.split('/')
      const found = citedRelease(connected, releases, { repository: `${owner}/${name}`, path: rest.join('/') })
      return found && { repository: found.repository, path: found.path, name: found.read.name }
    }
    expect(cited('Acme/Shop@v5.0.3/src/session.ts')).toEqual({ repository: 'acme/shop', path: 'src/session.ts', name: 'acme/shop@v5.0.3' })
    expect(cited('acme/platform/api@release-5/README.md')).toEqual({ repository: 'acme/platform/api', path: 'README.md', name: 'acme/platform/api@release-5' })
    // today's code, a release nobody opened, a repository that is not connected (any more), and a folder with an @ in its name
    expect(cited('acme/shop/src/session.ts')).toBeNull()
    expect(cited('acme/shop@v4/src/session.ts')).toBeNull()
    expect(cited('acme/gone@v5/src/session.ts')).toBeNull()
    for (const name of ['acme/shop@', 'acme/@v5.0.3', 'acme/shop@v5.0.3@v4', 'acme/shop@-x']) expect(cited(`${name}/src/session.ts`), name).toBeNull()
    expect(cited('acme/shop/packages/@acme/ui/index.ts')).toBeNull()
  })

  test('an answer tells of a release once, as it is now, and of a few at most', () => {
    const none: AgentChatCodeRead = { main: 0, onDemand: 0, opened: [] }
    const opening = withRelease(none, opened('acme/shop@v5', { state: 'opening', step: 'cloning', commit: null }))
    expect(opening.releases).toHaveLength(1)
    expect(withRelease(opening, opened('acme/shop@v5')).releases).toEqual([opened('acme/shop@v5')])
    // the same release in another repository is another line
    expect(withRelease(opening, opened('acme/shop@v5', { repositoryId: 'api', fullName: 'acme/api', name: 'acme/api@v5' })).releases).toHaveLength(2)
    let read = none
    for (let n = 0; n < CODE_RELEASES_OPENED_MAX + 3; n++) read = withRelease(read, opened(`acme/shop@v${n}`))
    expect(read.releases).toHaveLength(CODE_RELEASES_OPENED_MAX)
  })
})

describe('fitText', () => {
  test('short text is kept; long text is cut to the length', () => {
    expect(fitText('abc', 3)).toBe('abc')
    expect(fitText('abcdef', 3)).toBe('abc')
  })

  test('never in the middle of a surrogate pair', () => {
    expect(fitText('ab😀', 3)).toBe('ab')
    expect(fitText('ab😀c', 4)).toBe('ab😀')
  })
})
