/** RPO-3.2 and RPO-4: the addresses of commits, lines and pull requests on each host (`../host-pages.ts`). */
import { describe, expect, test } from 'bun:test'
import { authorsPage, commitPage, comparePage, filePage, folderPage, pullRequestAddressOf, pullRequestName, pullRequestPage } from '../host-pages.ts'

const SHA = 'a'.repeat(40)
const github = { provider: 'github', htmlUrl: 'https://github.com/acme/shop' }
const gitlab = { provider: 'gitlab', htmlUrl: 'https://git.example.test/tools/gitlab/acme/web/shop/' }
const azure = { provider: 'azure_devops', htmlUrl: 'https://dev.azure.com/contoso/Fabrikam%20Fiber/_git/Web%20Shop' }
const bitbucket = { provider: 'bitbucket', htmlUrl: 'https://bitbucket.org/contoso/web-shop' }
/** Bitbucket Data Center, below a path of its server. */
const server = { provider: 'bitbucket', htmlUrl: 'https://git.example.test/bitbucket/projects/SHOP/repos/web-shop' }

describe('the page of a commit, a file and a pull request', () => {
  test('each host has its own', () => {
    expect([github, gitlab, azure, bitbucket, server].map((r) => commitPage(r, SHA))).toEqual([
      `https://github.com/acme/shop/commit/${SHA}`,
      `https://git.example.test/tools/gitlab/acme/web/shop/-/commit/${SHA}`,
      `https://dev.azure.com/contoso/Fabrikam%20Fiber/_git/Web%20Shop/commit/${SHA}`,
      `https://bitbucket.org/contoso/web-shop/commits/${SHA}`,
      `https://git.example.test/bitbucket/projects/SHOP/repos/web-shop/commits/${SHA}`,
    ])
    expect([github, gitlab, azure, bitbucket, server].map((r) => pullRequestPage(r, 12))).toEqual([
      'https://github.com/acme/shop/pull/12',
      'https://git.example.test/tools/gitlab/acme/web/shop/-/merge_requests/12',
      'https://dev.azure.com/contoso/Fabrikam%20Fiber/_git/Web%20Shop/pullrequest/12',
      'https://bitbucket.org/contoso/web-shop/pull-requests/12',
      'https://git.example.test/bitbucket/projects/SHOP/repos/web-shop/pull-requests/12',
    ])
    expect(pullRequestName({ provider: 'bitbucket', fullName: 'contoso/web-shop' }, 12)).toBe('contoso/web-shop#12')
    expect([pullRequestName({ provider: 'github', fullName: 'acme/shop' }, 12), pullRequestName({ provider: 'gitlab', fullName: 'acme/web/shop' }, 12), pullRequestName({ provider: 'azure_devops', fullName: 'contoso/Fabrikam Fiber/Web Shop' }, 12)]).toEqual(['acme/shop#12', 'acme/web/shop!12', 'contoso/Fabrikam Fiber/Web Shop!12'])
  })

  test('what changed between two commits: the older one first, however the host writes it', () => {
    const [from, to] = [SHA, 'b'.repeat(40)]
    expect([github, gitlab, azure, bitbucket, server].map((r) => comparePage(r, from, to))).toEqual([
      `https://github.com/acme/shop/compare/${from}...${to}`,
      `https://git.example.test/tools/gitlab/acme/web/shop/-/compare/${from}...${to}`,
      `${azure.htmlUrl}/branchCompare?baseVersion=GC${from}&targetVersion=GC${to}&_a=files`,
      `${bitbucket.htmlUrl}/branches/compare/${to}..${from}`,
      `${server.htmlUrl}/compare/commits?sourceBranch=${to}&targetBranch=${from}`,
    ])
    for (const r of [{ provider: 'import', htmlUrl: 'https://app.test/x' }, { provider: null, htmlUrl: 'https://git.test/x' }, { provider: 'github', htmlUrl: 'javascript:alert(1)' }]) expect(comparePage(r, from, to)).toBeNull()
  })

  test('lines, one line, and no line', () => {
    const lines = { path: 'src/a.ts', commit: SHA, from: 3, to: 9 }
    expect([github, gitlab, azure, bitbucket, server].map((r) => filePage(r, lines))).toEqual([
      `https://github.com/acme/shop/blob/${SHA}/src/a.ts#L3-L9`,
      `https://git.example.test/tools/gitlab/acme/web/shop/-/blob/${SHA}/src/a.ts#L3-9`,
      `${azure.htmlUrl}?path=/src/a.ts&version=GC${SHA}&line=3&lineEnd=10&lineStartColumn=1&lineEndColumn=1&_a=contents`,
      `${bitbucket.htmlUrl}/src/${SHA}/src/a.ts#lines-3:9`,
      `${server.htmlUrl}/browse/src/a.ts?at=${SHA}#3-9`,
    ])
    // a last line that is not after the first is one line
    for (const to of [3, 1, null, undefined]) expect(filePage(github, { ...lines, to })).toBe(`https://github.com/acme/shop/blob/${SHA}/src/a.ts#L3`)
    expect(filePage(azure, { ...lines, to: null })).toContain('&line=3&lineEnd=4&')
    expect([bitbucket, server].map((r) => filePage(r, { ...lines, to: 3 })!.split('#')[1])).toEqual(['lines-3', '3'])
    expect([bitbucket, server].map((r) => filePage(r, { path: 'src/a.ts', commit: SHA }))).toEqual([`${bitbucket.htmlUrl}/src/${SHA}/src/a.ts`, `${server.htmlUrl}/browse/src/a.ts?at=${SHA}`])
    expect(filePage(azure, { path: 'src/a.ts', commit: SHA })).toBe(`${azure.htmlUrl}?path=/src/a.ts&version=GC${SHA}`)
  })

  test('who wrote the lines: on GitHub and GitLab, and nothing where the page for it is not known', () => {
    const lines = { path: 'a b/#x?.ts', commit: SHA, from: 3, to: 9 }
    expect([github, gitlab, azure, bitbucket, server, { provider: 'import', htmlUrl: 'https://app.test/x' }, { provider: null, htmlUrl: 'https://git.test/x' }, { provider: 'github', htmlUrl: 'javascript:alert(1)' }].map((r) => authorsPage(r, lines))).toEqual([
      `https://github.com/acme/shop/blame/${SHA}/a%20b/%23x%3F.ts#L3-L9`,
      `https://git.example.test/tools/gitlab/acme/web/shop/-/blame/${SHA}/a%20b/%23x%3F.ts#L3-9`,
      ...Array<null>(6).fill(null),
    ])
    expect([github, gitlab].map((r) => authorsPage(r, { ...lines, to: 3 })!.split('#').pop())).toEqual(['L3', 'L3'])
    expect(authorsPage(github, { ...lines, path: 'x'.repeat(5000) })).toBeNull()
  })

  test('a branch, the default branch, names with spaces and signs, and Markdown with lines as text', () => {
    expect(filePage(azure, { path: 'a b/c&d#e?.ts', commit: null, branch: 'work/ä b' })).toBe(`${azure.htmlUrl}?path=/a%20b/c%26d%23e%3F.ts&version=GBwork%2F%C3%A4%20b`)
    expect(filePage(azure, { path: 'a.ts', commit: null })).toBe(`${azure.htmlUrl}?path=/a.ts`)
    expect(filePage(github, { path: 'a b/#x?.md', commit: null, branch: 'work/a#b', from: 2 })).toBe('https://github.com/acme/shop/blob/work/a%23b/a%20b/%23x%3F.md?plain=1#L2')
    expect(filePage(gitlab, { path: 'README.md', commit: null, from: 2 })).toEndWith('/-/blob/HEAD/README.md?plain=1#L2')
    expect(filePage(github, { path: 'README.md', commit: null })).toEndWith('/blob/HEAD/README.md')
    const place = { path: 'a b/#x?.ts', commit: null }
    expect([null, 'main', 'work/ä#b'].map((branch) => filePage(bitbucket, { ...place, branch }))).toEqual(['HEAD/a%20b/%23x%3F.ts', 'main/a%20b/%23x%3F.ts', 'HEAD/a%20b/%23x%3F.ts?at=work%2F%C3%A4%23b'].map((rest) => `${bitbucket.htmlUrl}/src/${rest}`))
    expect([null, 'work/ä#b'].map((branch) => filePage(server, { ...place, branch }))).toEqual(['', '?at=refs%2Fheads%2Fwork%2F%C3%A4%23b'].map((rest) => `${server.htmlUrl}/browse/a%20b/%23x%3F.ts${rest}`))
  })

  test('a folder, and the whole repository', () => {
    expect([github, gitlab, azure, bitbucket, server].map((r) => folderPage(r, { path: 'src/my shop', commit: SHA }))).toEqual([
      `https://github.com/acme/shop/tree/${SHA}/src/my%20shop`,
      `https://git.example.test/tools/gitlab/acme/web/shop/-/tree/${SHA}/src/my%20shop`,
      `${azure.htmlUrl}?path=/src/my%20shop&version=GC${SHA}`,
      `${bitbucket.htmlUrl}/src/${SHA}/src/my%20shop`,
      `${server.htmlUrl}/browse/src/my%20shop?at=${SHA}`,
    ])
    expect([github, gitlab, azure, bitbucket, server].map((r) => folderPage(r, { path: '', commit: SHA }))).toEqual([
      `https://github.com/acme/shop/tree/${SHA}`,
      `https://git.example.test/tools/gitlab/acme/web/shop/-/tree/${SHA}`,
      `${azure.htmlUrl}?path=/&version=GC${SHA}`,
      `${bitbucket.htmlUrl}/src/${SHA}/`,
      `${server.htmlUrl}/browse/?at=${SHA}`,
    ])
    // an import has no page of a folder
    expect(folderPage({ provider: 'import', htmlUrl: 'https://app.example.test/code-imports/1' }, { path: 'src', commit: SHA })).toBeNull()
    expect(folderPage(github, { path: 'a'.repeat(5000), commit: SHA })).toBeNull()
    expect(folderPage({ provider: 'generic', htmlUrl: 'https://git.example.test/a' }, { path: 'src', commit: SHA })).toBeNull()
  })

  test('nothing for a host without known pages, a repository without an address, a wrong one, and an address that is too long', () => {
    for (const repo of [{ provider: 'generic', htmlUrl: 'https://git.example.test/a' }, { provider: null, htmlUrl: 'https://git.example.test/a' }, { ...azure, htmlUrl: null }, { ...github, htmlUrl: 'javascript:alert(1)' }, { ...github, htmlUrl: 'not an address' }]) {
      expect([commitPage(repo, SHA), filePage(repo, { path: 'a.ts', commit: SHA }), pullRequestPage(repo, 1)]).toEqual([null, null, null])
    }
    expect(filePage(github, { path: 'a'.repeat(5000), commit: SHA })).toBeNull()
    expect(filePage(github, { path: 'a.ts', commit: SHA }, 40)).toBeNull()
  })
})

describe('the repository and number of an address that a person pasted', () => {
  test('GitHub and GitLab, with what follows the number', () => {
    expect(pullRequestAddressOf(' https://github.com/acme/shop/pull/12/files#diff-1 ')).toEqual({ base: 'https://github.com/acme/shop', number: 12 })
    expect(pullRequestAddressOf('https://git.example.test/acme/web/shop/-/merge_requests/7?tab=notes')).toEqual({ base: 'https://git.example.test/acme/web/shop', number: 7 })
  })

  test('Bitbucket Cloud and Data Center', () => {
    expect(pullRequestAddressOf('https://bitbucket.org/contoso/web-shop/pull-requests/12/diff#chg-a')).toEqual({ base: bitbucket.htmlUrl, number: 12 })
    expect(pullRequestAddressOf('https://git.example.test/bitbucket/projects/SHOP/repos/web-shop/pull-requests/7/overview')).toEqual({ base: server.htmlUrl, number: 7 })
  })

  test('Azure DevOps by either name of the organisation, however it is encoded, and a project named like its repository', () => {
    const page = { base: azure.htmlUrl, number: 9 }
    for (const url of [
      `${azure.htmlUrl}/pullrequest/9`,
      `${azure.htmlUrl}/pullrequest/9?_a=files&path=/a.ts`,
      'https://dev.azure.com/contoso/Fabrikam Fiber/_git/Web Shop/pullrequest/9'.replaceAll(' ', '%20'),
      'https://contoso.visualstudio.com/Fabrikam%20Fiber/_git/Web%20Shop/pullrequest/9',
      'https://contoso.visualstudio.com/DefaultCollection/Fabrikam%20Fiber/_git/Web%20Shop/pullRequest/9',
    ]) {
      expect(pullRequestAddressOf(url), url).toEqual(page)
    }
    expect(pullRequestAddressOf('https://dev.azure.com/contoso/_git/shop/pullrequest/9')).toEqual({ base: 'https://dev.azure.com/contoso/shop/_git/shop', number: 9 })
  })

  test('nothing for another page, no number, or no address', () => {
    for (const url of ['https://github.com/acme/shop', 'https://github.com/acme/shop/pull/0', 'https://github.com/acme/shop/pull/12x', 'ftp://github.com/acme/shop/pull/12', 'pull/12', '']) expect(pullRequestAddressOf(url), url).toBeNull()
  })
})
