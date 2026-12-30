/** Repositories of GitHub: a new one, what stands about one, its people, labels and milestones, who has an issue, and the search in code and commits. */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { AtGithub, SHOP } from './github-world.ts'

const hub = new AtGithub()
const about = (repo = SHOP): any => hub.state().about[repo]
const issue = (number: number) => hub.state().issues.find((one: any) => one.issue === `${SHOP}#${number}`)

describe('a new repository', () => {
  test('is private and has a commit, and whoever looks after the organisation looks after it too', async () => {
    expect(await hub.done('make-repository', { repo: 'acme/new-shop', about: ' The next shop ', ignore: 'Node', license: 'mit' })).toEqual({ repo: 'acme/new-shop', branch: 'main', isPrivate: true, link: 'https://github.com/acme/new-shop' } as never)
    expect(about('acme/new-shop')).toMatchObject({ about: 'The next shop', isPrivate: true, people: { eddie: 'ADMIN', olivia: 'ADMIN' } })
    expect((await hub.done('find-files', { repo: 'acme/new-shop' })).map(({ path }: any) => path).sort()).toEqual(['.gitignore', 'LICENSE', 'README.md'])
    // it can be worked in at once
    await hub.done('make-branch', { repo: 'acme/new-shop', branch: 'agent/first' })
    await hub.done('make-commit', { repo: 'acme/new-shop', branch: 'agent/first', message: 'Begin', files: [{ path: 'src/index.ts', text: 'export {}\n' }] })
  })
  test('without a first commit it has no branch yet', async () => {
    await hub.done('make-repository', { repo: 'acme/empty', isEmpty: true })
    expect(await hub.done('list-branches', { repo: 'acme/empty' })).toEqual([] as never)
    await hub.refused('make-repository', { repo: 'acme/empty-too', isEmpty: true, license: 'mit' }, /With "isEmpty" there is no first commit/)
  })
  test('of the person themselves', async () => {
    expect((await hub.done('make-repository', { repo: 'Eddie/things' })).repo).toBe('eddie/things')
    hub.be('mia')
    // not one of somebody else, and not in an organisation that is none
    expect(await hub.tried('make-repository', { repo: 'eddie/other' })).toMatchObject({ kind: 'refused', code: 'not_allowed', message: expect.stringContaining('HTTP 404') })
    expect(await hub.tried('make-repository', { repo: 'nobody/other' })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
  })
  test('for everybody to see: a person says yes first', () => {
    const asks = (input: JsonObject) => hub.connector.asksFirst!({ operation: { app: 'github', action: 'make-repository', version: '1' }, input })
    expect(asks({ repo: 'acme/open', isPublic: true })).toEqual(['public'])
    expect(asks({ repo: 'acme/open', isPublic: false })).toEqual([])
    expect(asks({ repo: 'acme/open' })).toEqual([])
  })
  test('a name that is taken, also under its old name, or that is none', async () => {
    await hub.refused('make-repository', { repo: 'ACME/Shop' }, /There is a repository "acme\/shop" already/)
    await hub.do('repository', { repository: SHOP, name: 'store' })
    await hub.refused('make-repository', { repo: SHOP }, /"acme\/store" was called "acme\/shop" before/)
    for (const [repo, words] of [['acme', /repo/], ['acme/a b', /repo/], ['acme/x.git', /without "\.git"/], [`acme/${'x'.repeat(101)}`, /at most 100/], ['../x', /repo/], ['acme/..', /repo/]] as const) await hub.refused('make-repository', { repo }, words)
    await hub.refused('make-repository', { repo: 'acme/lines', about: 'one\ntwo' }, /"about" has to be one line/)
    expect(await hub.tried('make-repository', { repo: 'acme/none', license: 'mine' })).toMatchObject({ code: 'server_refused', message: expect.stringContaining('license_template is unknown') })
  })
  test('somebody makes one with this name in the same moment', async () => {
    await hub.between(async ({ method, path }) => (method === 'POST' && path.endsWith('/repos') ? (await hub.do('repository', { repository: 'acme/twin', new: true }), null) : null), async () => {
      expect(await hub.tried('make-repository', { repo: 'acme/twin' })).toMatchObject({ code: 'server_refused', message: expect.stringContaining('name already exists') })
    })
  })
  test('whoever does not belong to the organisation', async () => {
    hub.be('gina')
    expect(await hub.tried('make-repository', { repo: 'acme/of-gina' })).toMatchObject({ code: 'not_allowed' })
  })
  test('the answer is lost, and there is one', async () => {
    expect(await hub.lost('make-repository', { repo: 'acme/lost', about: 'Lost' }, 'POST', '/orgs/')).toMatchObject({ kind: 'found', times: 1, output: { repo: 'acme/lost', isPrivate: true } })
    // nobody has made it: it was not there, and another one has this name now
    const call = hub.call('make-repository', { repo: 'acme/other', about: 'Ours' })
    await hub.apps.fault({ fault: 'limit_429', service: 'github', method: 'POST', path: '/orgs/' })
    await hub.connector.write(call)
    await hub.do('repository', { repository: 'acme/other', new: true })
    expect(await hub.connector.findWrite!(call)).toMatchObject({ kind: 'not_found' })
  })
})

describe('what stands about one', () => {
  test('each field by itself, and nothing else changes', async () => {
    hub.be('adam')
    const before = about()
    await hub.done('change-repository', { repo: SHOP, about: 'What people buy', website: 'https://shop.acme.test', topics: ['shop', 'typescript', 'shop'] })
    expect(about()).toEqual({ ...before, about: 'What people buy', website: 'https://shop.acme.test', topics: ['shop', 'typescript'] })
    await hub.done('change-repository', { repo: SHOP, about: null, website: null, topics: [], hasWiki: false })
    expect(about()).toEqual({ ...before, about: null, website: '', hasWiki: false })
    await hub.done('change-repository', { repo: SHOP, hasIssues: false })
    expect(await hub.tried('read-issue', { repo: SHOP, issue: 2 })).toMatchObject({ kind: expect.stringMatching(/refused|not_sent/) })
  })
  test('what cannot be', async () => {
    hub.be('adam')
    await hub.refused('change-repository', { repo: SHOP }, /nothing here does/)
    await hub.refused('change-repository', { repo: SHOP, topics: ['Big Shop'] }, /"Big Shop" is no topic/)
    await hub.refused('change-repository', { repo: SHOP, website: 'javascript:alert(1)' }, /begins with "https:\/\/"/)
    await hub.refused('change-repository', { repo: SHOP, about: 'x'.repeat(351) }, /at most 350/, 'bad_input')
    await hub.do('repository', { repository: SHOP, archived: true })
    await hub.refused('change-repository', { repo: SHOP, about: 'x' }, /is archived/)
  })
  test('whoever only writes there may not', async () => {
    expect(await hub.tried('change-repository', { repo: SHOP, about: 'x' })).toMatchObject({ code: 'not_allowed' })
    hub.be('adam')
    await hub.do('rights', { administration: 'read' })
    expect(await hub.tried('change-repository', { repo: SHOP, about: 'x' })).toMatchObject({ code: 'not_allowed' })
  })
  test('the answer is lost between the two calls, and both are done again', async () => {
    hub.be('adam')
    expect(await hub.lost('change-repository', { repo: SHOP, about: 'Lost', topics: ['a', 'b'] }, 'PUT')).toMatchObject({ kind: 'found' })
    // the first of the two came through and the second one did not
    expect(await hub.lost('change-repository', { repo: SHOP, about: 'Lost again', topics: ['c'] }, 'PATCH')).toMatchObject({ kind: 'not_found' })
  })
  test('under its old name', async () => {
    hub.be('adam')
    await hub.do('repository', { repository: SHOP, name: 'store' })
    const { notes } = (await hub.answered('change-repository', { repo: SHOP, about: 'Renamed' })) as any
    expect(notes).toEqual(['"acme/shop" is called "acme/store" now.'])
    expect(about().about).toBe('Renamed')
  })
})

describe('who works there', () => {
  test('with their roles, and only those who may do so much', async () => {
    const all = await hub.done('list-people-of-repository', { repo: SHOP })
    expect(all).toHaveLength(9)
    expect(all.find(({ person }: any) => person === 'adam')).toEqual({ person: 'adam', role: 'maintain', isProgram: false, link: 'https://github.com/adam' })
    expect(all.find(({ person }: any) => person.startsWith('acme-agents')).isProgram).toBeTrue()
    expect((await hub.done('list-people-of-repository', { repo: SHOP, role: 'maintain' })).map(({ person }: any) => person)).toEqual(['olivia', 'adam'])
    expect(await hub.done<unknown>('list-people-of-repository', { repo: SHOP, onlyOutside: true })).toEqual([])
    hub.be('victor')
    expect(await hub.tried('list-people-of-repository', { repo: SHOP })).toMatchObject({ code: 'not_allowed' })
  })
})

describe('labels and milestones', () => {
  test('a label', async () => {
    expect(await hub.done('make-label', { repo: SHOP, label: 'needs a picture', color: '#D73A4A', about: 'Draw it' })).toEqual({ repo: SHOP, label: 'needs a picture', color: 'd73a4a' } as never)
    expect((await hub.done('make-label', { repo: SHOP, label: 'größer/kleiner?' })).color).toMatch(/^[0-9a-f]{6}$/)
    expect(about().labels.at(-1).label).toBe('größer/kleiner?')
    await hub.refused('make-label', { repo: SHOP, label: 'BUG' }, /has the label "bug" already/)
    await hub.refused('make-label', { repo: SHOP, label: 'x', color: 'red' }, /six signs/)
    await hub.refused('make-label', { repo: SHOP, label: '  ' }, /something in it/)
    hub.be('gus')
    expect(await hub.tried('make-label', { repo: SHOP, label: 'of gus' })).toMatchObject({ code: 'not_allowed' })
  })
  test('the answer is lost: one label, and it is ours only when it looks like it', async () => {
    expect(await hub.lost('make-label', { repo: SHOP, label: 'lost', color: '000000' }, 'POST', '/repos/')).toMatchObject({ kind: 'found', output: { label: 'lost' } })
    expect(about().labels.filter(({ label }: any) => label === 'lost')).toHaveLength(1)
  })
  test('a milestone: made, moved, closed, opened', async () => {
    expect(await hub.done('make-milestone', { repo: SHOP, title: 'Autumn', due: '2027-09-30', text: 'Leaves' })).toEqual({ repo: SHOP, milestone: 'Autumn', due: '2027-09-30', isClosed: false, issues: { open: 0, closed: 0 }, link: 'https://github.com/acme/shop/milestone/3' } as never)
    await hub.done('change-issue', { repo: SHOP, issue: 3, milestone: 'Autumn' })
    expect(await hub.done('change-milestone', { repo: SHOP, milestone: 'autumn', title: 'Late autumn', due: null, isClosed: true })).toMatchObject({ milestone: 'Late autumn', due: null, isClosed: true, issues: { open: 1, closed: 0 } })
    expect(issue(3).milestone).toBe('Late autumn')
    // a closed one is found too, by its name
    expect(await hub.done('change-milestone', { repo: SHOP, milestone: 'Late autumn', isClosed: false, text: null })).toMatchObject({ isClosed: false })
    expect(about().milestones.at(-1)).toEqual({ milestone: 'Late autumn', due: null, isClosed: false, about: null })
  })
  test('what cannot be', async () => {
    await hub.refused('make-milestone', { repo: SHOP, title: 'spring' }, /has the milestone "Spring" already/)
    await hub.done('change-milestone', { repo: SHOP, milestone: 'Spring', isClosed: true })
    await hub.refused('make-milestone', { repo: SHOP, title: 'Spring' }, /already, and it is closed/)
    await hub.refused('make-milestone', { repo: SHOP, title: 'x', due: '2027-02-30' }, /due/)
    await hub.refused('change-milestone', { repo: SHOP, milestone: 'Winter', isClosed: true }, /has no milestone "Winter"\. Its milestones: /)
    await hub.refused('change-milestone', { repo: SHOP, milestone: 'Summer' }, /nothing here does/)
    await hub.refused('change-milestone', { repo: SHOP, milestone: 'Summer', title: 'spring' }, /has the milestone "Spring" already, and it is closed/)
    // only the letters are other ones
    expect((await hub.done('change-milestone', { repo: SHOP, milestone: 'Summer', title: 'SUMMER' })).milestone).toBe('SUMMER')
  })
  test('lost answers', async () => {
    expect(await hub.lost('make-milestone', { repo: SHOP, title: 'Lost', due: '2027-05-01' }, 'POST')).toMatchObject({ kind: 'found', times: 1, output: { milestone: 'Lost', due: '2027-05-01' } })
    expect(await hub.lost('change-milestone', { repo: SHOP, milestone: 'Lost', title: 'Found', due: '2027-05-02', isClosed: true }, 'PATCH')).toMatchObject({ kind: 'found', output: { milestone: 'Found', isClosed: true } })
    expect(about().milestones.filter(({ milestone }: any) => /lost|found/i.test(milestone))).toHaveLength(1)
  })
  test('more than a page of milestones', async () => {
    await hub.do('repository', { repository: SHOP, milestones: Array.from({ length: 130 }, (_, n) => `Week ${n}`) })
    expect((await hub.done('change-milestone', { repo: SHOP, milestone: 'Week 129', isClosed: true })).isClosed).toBeTrue()
  })
})

describe('who has an issue, and whether others can write there', () => {
  test('somebody takes it on and somebody gives it back', async () => {
    expect(await hub.done('assign', { repo: SHOP, issue: 2, add: ['@eddie', 'ADAM'], remove: ['mia'] })).toEqual({ people: ['eddie', 'adam'] } as never)
    expect(issue(2).assignees).toEqual(['eddie', 'adam'])
    // a second time it is the same
    expect(await hub.done('assign', { repo: SHOP, issue: 2, add: ['eddie'] })).toEqual({ people: ['eddie', 'adam'] } as never)
    expect((await hub.done('assign', { repo: SHOP, issue: 5, add: ['mia'] })).people).toEqual(['mia'])
  })
  test('what cannot be, and what GitHub leaves out in silence', async () => {
    await hub.refused('assign', { repo: SHOP, issue: 2 }, /Say who takes it on/)
    await hub.refused('assign', { repo: SHOP, issue: 2, add: ['mia'], remove: ['Mia'] }, /stands in "add" and in "remove"/)
    await hub.refused('assign', { repo: SHOP, issue: 2, add: ['nobody-here'] }, /nobody-here/)
    await hub.refused('assign', { repo: SHOP, issue: 2, add: ['victor'] }, /victor/)
    hub.be('victor')
    await hub.refused('assign', { repo: SHOP, issue: 3, remove: ['mia', 'adam'], add: ['eddie'] }, /takes the role "Triage"/, 'not_allowed')
    // whoever has none may not take somebody away either, and GitHub says yes to it
    await hub.do('change', { issue: `${SHOP}#3`, assignees: ['adam'] })
    await hub.refused('assign', { repo: SHOP, issue: 3, remove: ['adam'] }, /has said yes and changed nothing/, 'server_refused')
  })
  test('ten people at most', async () => {
    for (let n = 0; n < 10; n++) await hub.apps.do('github', 'change', { issue: `${SHOP}#2`, assignees: ['mia'] })
    await hub.refused('assign', { repo: SHOP, issue: 2, add: Array.from({ length: 10 }, (_, n) => `person-${n}`) }, /at most 10 people/)
  })
  test('the answer is lost', async () => {
    expect(await hub.lost('assign', { repo: SHOP, issue: 3, add: ['mia'] }, 'POST')).toMatchObject({ kind: 'found', output: { people: ['mia'] } })
    expect(await hub.lost('assign', { repo: SHOP, issue: 3, remove: ['mia'] }, 'DELETE')).toMatchObject({ kind: 'found', output: { people: [] } })
  })
  test('locked: only those with a role write there', async () => {
    await hub.done('lock-issue', { repo: SHOP, issue: 2, reason: 'heated' })
    expect(about().locked).toEqual({ 2: 'too heated' })
    hub.be('victor')
    expect(await hub.tried('write-comment', { repo: SHOP, issue: 2, text: 'Me too' })).toMatchObject({ code: 'not_allowed', message: expect.stringContaining('issue is locked') })
    expect(await hub.tried('unlock-issue', { repo: SHOP, issue: 2 })).toMatchObject({ code: 'not_allowed' })
    hub.be('eddie')
    await hub.done('write-comment', { repo: SHOP, issue: 2, text: 'We are at it.' })
    await hub.done('unlock-issue', { repo: SHOP, issue: 2 })
    expect(about().locked).toEqual({})
    expect(await hub.lost('lock-issue', { repo: SHOP, issue: 5 }, 'PUT')).toMatchObject({ kind: 'found' })
    expect(await hub.lost('unlock-issue', { repo: SHOP, issue: 5 }, 'DELETE')).toMatchObject({ kind: 'found' })
    expect(await hub.tried('lock-issue', { repo: SHOP, issue: 999 })).toMatchObject({ code: 'not_found' })
  })
})

describe('the search in code and in commits', () => {
  test('files with all the words, their lines and their commit', async () => {
    const found = await hub.done('find-code', { words: 'total prices', repos: [SHOP] })
    expect(found).toEqual([{ repo: SHOP, path: 'src/checkout.ts', commit: hub.state().branches[SHOP].main, parts: ['export const total = (prices: number[]) => prices.reduce((a, b) => a + b, 0)'], link: expect.stringContaining('/blob/') }])
    expect((await hub.done('find-code', { words: 'label', owner: 'acme' })).map(({ path }: any) => path)).toEqual(['src/label.ts'])
    const paths = async (more: JsonObject): Promise<string[]> => (await hub.done('find-code', { words: 'shop', repos: [SHOP], ...more })).map(({ path }: any) => path)
    expect(await paths({})).toEqual(['README.md'])
    expect(await paths({ ending: '.md' })).toEqual(['README.md'])
    expect(await paths({ folder: '/docs/' })).toEqual([])
    expect(await paths({ file: 'readme.md', language: 'Markdown' })).toEqual(['README.md'])
  })
  test('what is new comes some minutes later, and only from the main branch', async () => {
    await hub.do('file', { path: 'new.md', text: 'unheard' })
    await hub.do('file', { path: 'aside.md', text: 'unheard', branch: 'round' })
    expect(await hub.done<unknown>('find-code', { words: 'unheard', owner: 'acme' })).toEqual([])
    hub.later(61_000)
    expect((await hub.done('find-code', { words: 'unheard', owner: 'acme' })).map(({ path }: any) => path)).toEqual(['new.md'])
  })
  test('words that are orders of the search stay words', async () => {
    expect(await hub.done<unknown>('find-code', { words: 'total repo:acme/payroll', owner: 'acme' })).toEqual([])
    await hub.refused('find-code', { words: '"" - :', owner: 'acme' }, /a word with a letter or a digit/)
    await hub.refused('find-code', { words: 'x'.repeat(201), owner: 'acme' }, /./, 'bad_input')
    await hub.refused('find-code', { words: 'x', repos: ['acme/shop extension:ts'] }, /repo/)
  })
  test('ten times a minute, and then GitHub says when it goes on', async () => {
    for (let n = 0; n < 10; n++) await hub.done('find-code', { words: 'total', owner: 'acme' })
    expect(await hub.tried('find-code', { words: 'total', owner: 'acme' })).toMatchObject({ code: 'too_many_calls' })
    // after its minute it goes on
    hub.later(61_000)
    hub.be('eddie')
    expect(await hub.done('find-code', { words: 'total', owner: 'acme' })).not.toEqual([])
  })
  test('commits by words, person and day', async () => {
    expect(await hub.done('find-commits', { words: 'logo', repos: [SHOP] })).toMatchObject([{ repo: SHOP, message: 'A logo' }])
    expect(await hub.done<unknown>('find-commits', { words: 'logo', owner: 'acme', author: 'adam' })).toEqual([])
    expect(await hub.done('find-commits', { words: 'logo', owner: 'acme', author: '@Mia' })).toHaveLength(1)
    expect(await hub.done<unknown>('find-commits', { words: 'logo', owner: 'acme', from: '2027-03-01T00:00:00Z' })).toEqual([])
    expect(await hub.done('find-commits', { words: 'logo', owner: 'acme', until: '2027-03-01T00:00:00Z' })).toHaveLength(1)
  })
  test('a repository that the account may not see', async () => {
    expect(await hub.tried('find-code', { words: 'x', repos: ['acme/payroll'] })).toMatchObject({ code: 'server_refused' })
  })
  test('more than a page', async () => {
    for (let n = 0; n < 45; n++) await hub.do('file', { path: `many/${n}.md`, text: 'plenty of it' })
    hub.later(61_000)
    expect(await hub.done('find-code', { words: 'plenty', owner: 'acme', folder: 'many' }, { limit: 200 })).toHaveLength(45)
    expect(await hub.done('find-code', { words: 'plenty', owner: 'acme' }, { limit: 5 })).toHaveLength(5)
  })
})
