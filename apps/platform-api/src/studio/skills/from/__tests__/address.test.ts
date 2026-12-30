/** BLD-7 (#2206): links as people copy them from the browser, two of each of the six kinds on four hosts, and what else is pasted into the field. */
import { describe, expect, test } from 'bun:test'
import { createFakeNetwork } from '../../../../../test/fakes/fake-network.ts'
import { addressOf } from '../../where.ts'
import { allowedLine, isBelow, namesNeeded, placeIn, readAddress, type KnownRef } from '../address.ts'
import { nameNow } from '../open-place.ts'

const MAIN = '1'.repeat(40)
const NEW = '2'.repeat(40)
const TAG = '3'.repeat(40)
const OLD = 'a1b2c3d4e5f60718293a4b5c6d7e8f9001122334'
/** The names that every repository of these tests has. */
const REFS: readonly KnownRef[] = [
  { name: 'HEAD', sha: MAIN, target: 'refs/heads/main' },
  { name: 'refs/heads/main', sha: MAIN, target: null },
  { name: 'refs/heads/feature/new-letters', sha: NEW, target: null },
  { name: 'refs/heads/v1.2.0-next', sha: NEW, target: null },
  { name: 'refs/tags/v1.2.0', sha: TAG, target: null },
  { name: 'refs/tags/release/2026', sha: TAG, target: null },
]
/** Only what was asked for, as a server answers: every name that begins with it. */
const answered = (needed: readonly string[]) => REFS.filter(({ name }) => needed.some((one) => name.startsWith(one)))

function meant(link: string): string {
  const read = readAddress(link)
  if (!read.ok) return read.why
  const { repository, behind } = read.address
  const place = placeIn(behind, answered(namesNeeded(behind)))
  return place ? `${repository} | ${place.ref.kind} ${place.ref.kind === 'default' ? '' : `${place.ref.name} `}${place.commit.slice(0, 7)} | ${place.path}` : `${repository} | nothing`
}

const GH = 'https://github.com/acme/agent-skills'
const GL = 'https://gitlab.com/acme/office/agent-skills'
const BB = 'https://bitbucket.org/acme/agent-skills'
const AZ = 'https://dev.azure.com/acme/Office%20Tools/_git/agent-skills'
const [all, tag, tagSlash, branch, old] = ['default 1111111', 'tag v1.2.0 3333333', 'tag release/2026 3333333', 'branch feature/new-letters 2222222', `commit ${OLD} a1b2c3d`]

/** Kind, link, repository, and what it means. */
const SAMPLES: ReadonlyArray<readonly [string, string, string, string]> = [
  // GitHub
  ['repository', `${GH}`, GH, `${all} | `],
  ['repository', `${GH}?tab=readme-ov-file#readme`, GH, `${all} | `],
  ['folder', `${GH}/tree/main/skills/travel-costs`, GH, 'branch main 1111111 | skills/travel-costs'],
  ['folder', `${GH}/tree/feature/new-letters/skills/letters%20to%20customers`, GH, `${branch} | skills/letters to customers`],
  ['branch', `${GH}/tree/feature/new-letters`, GH, `${branch} | `],
  ['branch', `${GH}/tree/v1.2.0-next`, GH, 'branch v1.2.0-next 2222222 | '],
  ['tag', `${GH}/tree/v1.2.0`, GH, `${tag} | `],
  ['tag', `${GH}/releases/tag/release%2F2026`, GH, `${tagSlash} | `],
  ['commit', `${GH}/commit/${OLD}`, GH, `${old} | `],
  ['commit', `${GH}/tree/${OLD}/skills`, GH, `${old} | skills`],
  ['file', `${GH}/blob/main/skills/travel-costs/SKILL.md?plain=1#L14`, GH, 'branch main 1111111 | skills/travel-costs/SKILL.md'],
  ['file', `https://raw.githubusercontent.com/acme/agent-skills/refs/heads/feature/new-letters/skills/travel-costs/SKILL.md`, GH, `${branch} | skills/travel-costs/SKILL.md`],
  // GitLab
  ['repository', `${GL}`, GL, `${all} | `],
  ['repository', `${GL}/-/tree/main?ref_type=heads`, GL, 'branch main 1111111 | '],
  ['folder', `${GL}/-/tree/main/skills/travel-costs?ref_type=heads`, GL, 'branch main 1111111 | skills/travel-costs'],
  ['folder', `${GL}/-/tree/feature/new-letters/skills/letters%20to%20customers`, GL, `${branch} | skills/letters to customers`],
  ['branch', `${GL}/-/tree/feature/new-letters?ref_type=heads`, GL, `${branch} | `],
  ['branch', `${GL}/-/commits/feature%2Fnew-letters`, GL, `${branch} | `],
  ['tag', `${GL}/-/tags/v1.2.0`, GL, `${tag} | `],
  ['tag', `${GL}/-/tree/release/2026?ref_type=tags`, GL, `${tagSlash} | `],
  ['commit', `${GL}/-/commit/${OLD}`, GL, `${old} | `],
  ['commit', `${GL}/-/tree/${OLD}/skills/travel-costs`, GL, `${old} | skills/travel-costs`],
  ['file', `${GL}/-/blob/main/skills/travel-costs/SKILL.md?ref_type=heads#L3-9`, GL, 'branch main 1111111 | skills/travel-costs/SKILL.md'],
  ['file', `${GL}/-/raw/v1.2.0/SKILL.md?inline=false`, GL, `${tag} | SKILL.md`],
  // Bitbucket
  ['repository', `${BB}/src/main/`, BB, 'branch main 1111111 | '],
  ['repository', `${BB}`, BB, `${all} | `],
  ['folder', `${BB}/src/main/skills/travel-costs/`, BB, 'branch main 1111111 | skills/travel-costs'],
  ['folder', `${BB}/src/${OLD}/skills/letters%20to%20customers/?at=feature%2Fnew-letters`, BB, `${branch} | skills/letters to customers`],
  ['branch', `${BB}/branch/feature/new-letters`, BB, `${branch} | `],
  ['branch', `${BB}/src/${OLD}/?at=feature%2Fnew-letters`, BB, `${branch} | `],
  ['tag', `${BB}/src/v1.2.0/`, BB, `${tag} | `],
  ['tag', `${BB}/commits/tag/release/2026`, BB, `${tagSlash} | `],
  ['commit', `${BB}/commits/${OLD}`, BB, `${old} | `],
  ['commit', `${BB}/src/${OLD}/`, BB, `${old} | `],
  ['file', `${BB}/src/main/skills/travel-costs/SKILL.md#lines-14`, BB, 'branch main 1111111 | skills/travel-costs/SKILL.md'],
  ['file', `${BB}/raw/${OLD}/skills/travel-costs/SKILL.md`, BB, `${old} | skills/travel-costs/SKILL.md`],
  // Azure DevOps
  ['repository', `${AZ}`, AZ, `${all} | `],
  ['repository', 'https://acme@dev.azure.com/acme/Office%20Tools/_git/agent-skills', AZ, `${all} | `],
  ['folder', `${AZ}?path=/skills/travel-costs`, AZ, `${all} | skills/travel-costs`],
  ['folder', `${AZ}?path=%2Fskills%2Fletters%20to%20customers&version=GBfeature%2Fnew-letters&_a=contents`, AZ, `${branch} | skills/letters to customers`],
  ['branch', `${AZ}?version=GBfeature/new-letters`, AZ, `${branch} | `],
  ['branch', 'https://acme.visualstudio.com/DefaultCollection/Office%20Tools/_git/agent-skills?version=GBmain', AZ, 'branch main 1111111 | '],
  ['tag', `${AZ}?version=GTv1.2.0`, AZ, `${tag} | `],
  ['tag', `${AZ}?path=/skills&version=GTrelease%2F2026`, AZ, `${tagSlash} | skills`],
  ['commit', `${AZ}/commit/${OLD}?refName=refs%2Fheads%2Fmain`, AZ, `${old} | `],
  ['commit', `${AZ}?version=GC${OLD}&path=/skills`, AZ, `${old} | skills`],
  ['file', `${AZ}?path=/skills/travel-costs/SKILL.md&version=GBmain&line=14&lineEnd=15&lineStartColumn=1&lineEndColumn=1&_a=contents`, AZ, 'branch main 1111111 | skills/travel-costs/SKILL.md'],
  ['file', `${AZ}?path=/skills/travel-costs/SKILL.md&_a=preview`, AZ, `${all} | skills/travel-costs/SKILL.md`],
]

describe('links of the six kinds on four hosts', () => {
  test('there are two of each kind on each host', () => {
    const of = Map.groupBy(SAMPLES, ([kind, , repository]) => `${kind} ${repository}`)
    expect([SAMPLES.length, of.size, [...of.values()].every((some) => some.length === 2)]).toEqual([48, 24, true])
  })
  test.each(SAMPLES.map((sample) => [...sample] as const))('%s: %s', (_kind, link, repository, words) => {
    expect(meant(link)).toBe(`${repository} | ${words}`)
  })
})

test('as Git itself takes it, without the scheme, with a sign behind it, and with other letters in the host', () => {
  for (const link of [
    'https://github.com/acme/agent-skills.git', 'git@github.com:acme/agent-skills.git', 'ssh://git@github.com/acme/agent-skills.git', 'git+https://github.com/acme/agent-skills.git', 'github.com/acme/agent-skills',
    ' https://www.github.com/acme/agent-skills/ ', 'HTTPS://GitHub.com/acme/agent-skills', '<https://github.com/acme/agent-skills>', 'http://github.com/acme/agent-skills', `${GH}/branches`, `${GH}/tags`, `${GH}/releases`,
  ]) expect([link, meant(link)]).toEqual([link, `${GH} | ${all} | `])
  expect(meant('git@gitlab.com:acme/office/agent-skills.git')).toBe(`${GL} | ${all} | `)
  expect(meant('git@bitbucket.org:acme/agent-skills.git')).toBe(`${BB} | ${all} | `)
  expect(meant('git@ssh.dev.azure.com:v3/acme/Office%20Tools/agent-skills')).toBe(`${AZ} | ${all} | `)
  expect(meant('https://dev.azure.com/acme/_git/agent-skills')).toBe(`https://dev.azure.com/acme/_git/agent-skills | ${all} | `)
  expect(meant('https://gitlab.com/acme/agent-skills/tree/main/skills')).toBe('https://gitlab.com/acme/agent-skills | branch main 1111111 | skills')
})

test('servers of a company are known by the shape of their links', () => {
  const kinds = (link: string) => {
    const read = readAddress(link)
    return read.ok ? [read.address.host, read.address.name, read.address.cloneUrls] : read.why
  }
  expect(meant('https://git.acme.example/agents/skills/tree/main')).toBe('https://git.acme.example/agents/skills | branch main 1111111 | ')
  expect(kinds('https://git.acme.example/agents/skills/tree/main')).toEqual(['github', 'agents/skills', ['https://git.acme.example/agents/skills.git']])
  expect(meant('https://git.acme.example:8443/a/b/c/skills/-/tree/feature/new-letters/x')).toBe(`https://git.acme.example:8443/a/b/c/skills | ${branch} | x`)
  expect(kinds('https://git.acme.example:8443/a/b/c/skills/-/tree/main')).toEqual(['gitlab', 'a/b/c/skills', ['https://git.acme.example:8443/a/b/c/skills.git']])
  expect(meant('https://codeberg.org/acme/skills/src/tag/v1.2.0/letters')).toBe(`https://codeberg.org/acme/skills | ${tag} | letters`)
  expect(meant(`https://codeberg.org/acme/skills/src/commit/${OLD}/letters/SKILL.md`)).toBe(`https://codeberg.org/acme/skills | ${old} | letters/SKILL.md`)
  expect(meant('https://bitbucket.acme.example/projects/AG/repos/skills/browse/letters?at=refs%2Fheads%2Ffeature%2Fnew-letters')).toBe(`https://bitbucket.acme.example/projects/AG/repos/skills | ${branch} | letters`)
  expect(kinds('https://bitbucket.acme.example/git/projects/AG/repos/skills/browse')).toEqual(['bitbucket', 'AG/skills', ['https://bitbucket.acme.example/git/scm/AG/skills.git']])
  expect(kinds('https://bitbucket.acme.example/scm/AG/skills.git')).toEqual(['bitbucket', 'AG/skills', ['https://bitbucket.acme.example/scm/AG/skills.git']])
  expect(kinds('https://bitbucket.acme.example/users/mia/repos/skills')).toEqual(['bitbucket', '~mia/skills', ['https://bitbucket.acme.example/scm/~mia/skills.git']])
  expect(meant('https://devops.acme.example/tfs/Main/Office/_git/skills?path=/letters&version=GTv1.2.0')).toBe(`https://devops.acme.example/tfs/Main/Office/_git/skills | ${tag} | letters`)
  // nobody knows this one: the address is that of the repository
  expect(kinds('https://git.acme.example/pub/scm/skills')).toEqual([null, 'pub/scm/skills', ['https://git.acme.example/pub/scm/skills.git', 'https://git.acme.example/pub/scm/skills']])
  expect(kinds('https://git.acme.example/pub/scm/skills.git')).toEqual([null, 'pub/scm/skills', ['https://git.acme.example/pub/scm/skills.git']])
})

test('what is no link to a repository is said, each with its own word', () => {
  for (const [link, why] of [
    ['', 'no_address'], ['travel costs', 'no_address'], ['skills', 'no_address'], ['ftp://github.com/acme/skills', 'no_address'], ['file:///etc/passwd', 'no_address'], ['javascript:alert(1)', 'no_address'], ['https://', 'no_address'],
    ['https://localhost/acme/skills', 'no_address'], [`https://github.com/acme/${'x'.repeat(2_000)}`, 'no_address'], ['https://github.com/acme/sk\u200bills', 'no_address'], ['https://github.com/acme/%2e%2e%2fother/skills', 'no_address'], ['https://github.com/acme/a%2Fb', 'no_address'],
    ['https://github.com\\@evil.example/acme/skills', 'no_address'], ['https://github.com/%zz/skills', 'no_address'],
    ['https://mia:secret@github.com/acme/skills', 'password'], ['https://ghp_abcdefghijklmnop@github.com/acme/skills', 'password'],
    ['https://github.com', 'no_repository'], ['https://github.com/acme', 'no_repository'], ['https://gitlab.com/acme', 'no_repository'], ['https://bitbucket.org/acme', 'no_repository'], ['https://dev.azure.com/acme/Office', 'no_repository'], ['https://git.acme.example/', 'no_repository'],
    ['https://github.com/acme/skills/issues/7', 'other_page'], ['https://github.com/acme/skills/pull/7/files', 'other_page'], ['https://gitlab.com/acme/skills/-/merge_requests/7', 'other_page'], ['https://bitbucket.org/acme/skills/pull-requests/7', 'other_page'],
    ['https://dev.azure.com/acme/Office/_git/skills/pullrequest/7', 'other_page'], ['https://github.com/acme/skills/wiki', 'other_page'],
  ] as const) expect([link, meant(link)]).toEqual([link, why])
})

test('a name that the repository does not have leads nowhere, and a short id of a commit is none', () => {
  expect(meant(`${GH}/tree/no-such-branch/skills`)).toBe(`${GH} | nothing`)
  expect(meant(`${GH}/tree/feature`)).toBe(`${GH} | nothing`)
  expect(meant(`${GH}/commit/a1b2c3d`)).toBe(`${GH} | nothing`)
  expect(meant(`${GH}/tree/HEAD/skills`)).toBe(`${GH} | ${all} | skills`)
  expect(placeIn({ is: 'nothing' }, [])).toBeNull()
  // the branch comes first where a tag has its name
  expect(placeIn({ is: 'words', kind: null, words: 'v1/x' }, [{ name: 'refs/tags/v1', sha: TAG, target: null }, { name: 'refs/heads/v1', sha: NEW, target: null }])).toMatchObject({ ref: { kind: 'branch' }, commit: NEW, path: 'x' })
  expect(placeIn({ is: 'words', kind: 'tag', words: 'v1/x' }, [{ name: 'refs/tags/v1', sha: TAG, target: null }, { name: 'refs/heads/v1', sha: NEW, target: null }])).toMatchObject({ ref: { kind: 'tag' }, commit: TAG })
})

test('the list of an organisation: a server, or what stands on it, never a part of a name', () => {
  expect(['https://GitHub.com/Acme/', 'git.acme.example:8443', ' github.com/acme/skills.git ', 'gitlab.com/acme/office'].map(allowedLine)).toEqual(['github.com/Acme', 'git.acme.example:8443', 'github.com/acme/skills', 'gitlab.com/acme/office'])
  expect(['', 'github', '*.acme.example', 'mia@github.com/acme', 'github.com/a b', 'github.com/acme?x=1', 'x'.repeat(301)].map(allowedLine)).toEqual([null, null, null, null, null, null, null])
  for (const [line, repository, is] of [
    ['github.com', 'https://github.com/acme/skills', true], ['github.com/Acme', 'https://github.com/acme/skills', true], ['github.com/acme/skills', 'https://github.com/acme/skills', true],
    ['github.com/acme', 'https://github.com/acme-other/skills', false], ['github.com', 'https://github.com.evil.example/acme/skills', false], ['github.com/acme/skills', 'https://github.com/acme/skills-of-others', false],
    ['git.acme.example', 'https://git.acme.example:8443/acme/skills', false], ['git.acme.example/Acme', 'https://git.acme.example/acme/skills', false], ['dev.azure.com/acme/Office%20Tools', 'https://dev.azure.com/acme/Office%20Tools/_git/skills', true],
  ] as const) expect([line, repository, isBelow(line, repository)]).toEqual([line, repository, is])
})

test('another name is only what the same host says, and never a page to sign in or a place in the repository', async () => {
  const net = createFakeNetwork()
  let answer = () => new Response(null)
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => answer() })
  net.route('github.com', { addresses: ['93.184.215.14'], port: server.port! })
  const now = async () => {
    const found = await nameNow({ resolve: net.resolve, fetch: net.fetch }, addressOf('https://github.com/acme/house'))
    return found && found.repository
  }
  const to = (location: string, status = 301) => () => new Response(null, { status, headers: { location } })
  try {
    for (const [says, is] of [
      [to('https://github.com/acme/new-house'), 'https://github.com/acme/new-house'], [to('/others/house', 302), 'https://github.com/others/house'], [to('https://github.com/Acme/House'), null],
      [to('https://evil.test/acme/house'), null], [to('https://github.com/login?return_to=%2Facme%2Fhouse'), null], [to('/users/sign_in', 302), null], [to('/login/oauth', 302), null], [to('https://github.com/acme/new-house/tree/main'), null], [to('http://[not an address'), null],
      [() => new Response('A page'), null], [() => new Response(null, { status: 404 }), null], [() => new Response(null, { status: 429 }), undefined], [() => new Response(null, { status: 502 }), undefined],
    ] as const) {
      answer = says
      expect([says().status, says().headers.get('location'), await now()]).toEqual([says().status, says().headers.get('location'), is])
    }
  } finally {
    await server.stop(true)
  }
  expect(await now()).toBeUndefined()
})
