/**
 * The page about Git (STU-11) as HTML, for every state and problem that the service can name, and what it asks for. In the browser, with the
 * made-up GitHub: apps/web/e2e/studio/git.e2e.ts.
 */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import {
  STUDIO_GIT_DECISIONS, STUDIO_GIT_LIMITS, STUDIO_GIT_PROBLEMS, StudioGitConnect, StudioGitConnection, StudioGitDecide,
  type Repository, type StudioGitProblem, type StudioGitProblemCode,
} from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { errorAnswer, fakeFetch, IDS, type Answer } from '../../../shell/__tests__/fake-fetch'
import { createWebPlatformClient } from '../../../shell/platform'
import { Connected } from '../Connected'
import { OutOfStep } from '../Decision'
import { GitStore, lookAgainMs, newestOf } from '../git-store'
import { branchFault, choicesOf, cleanFolder, connectProblem, decideProblem, decisionOf, filesInConflict, folderFault, folderFor, PROBLEM_WORDS, takeWords } from '../model'

setupI18n()
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const words = (text: string) => text.replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replaceAll(/\s+/g, ' ')

const AT = '2026-12-25T10:00:00.000Z'
const COMMIT = 'abcdef0123456789abcdef0123456789abcdef01'
const link = (commit: string, author: string | null = null) => ({ commit, url: `https://github.test/acme/shop/commit/${commit}`, author })
/** Checked against the schema of the route, so that no test here shows an answer that the server never gives. */
const connection = (more: Partial<StudioGitConnection> = {}): StudioGitConnection =>
  StudioGitConnection.parse({
    repository: { id: IDS.created, fullName: 'acme/shop', provider: 'github', url: 'https://github.test/acme/shop', removed: false },
    folder: 'agents/refund', branch: 'main', mode: 'branch', connectedAt: AT, connectedBy: { id: IDS.user, name: 'Olivia Owner' }, state: 'in_step', version: 2, lookedAt: AT, toldOfPushes: true,
    request: null, problem: null, others: { total: 0, names: [] }, commits: [{ version: 2, read: null, written: link(COMMIT), within: null }], ...more,
  })
const problem = (code: StudioGitProblemCode, more: Partial<StudioGitProblem> = {}): StudioGitProblem => ({ code, since: AT, commit: COMMIT, url: link(COMMIT).url, version: 3, ...more })

const show = (more: Partial<StudioGitConnection> = {}, may: { edit?: boolean; manage?: boolean } = {}) =>
  html(<Connected connection={connection(more)} orgSlug="acme-dev" mayEdit={may.edit ?? true} mayManage={may.manage ?? true} onLook={async () => {}} onChange={() => {}} onDisconnect={() => {}} />)
const stopped = (of: StudioGitProblem, mayEdit = true, isMain = false) => {
  // the whole answer has to be one that the server can give
  const { version } = connection({ state: 'stopped', problem: of })
  return html(<OutOfStep problem={of} connection={{ version }} orgSlug="acme-dev" projectId={IDS.created} isMain={isMain} mayEdit={mayEdit} onDecide={async () => {}} />)
}

describe('a connected project', () => {
  test('says where the files stand, who connected it, and that the newest version is there', () => {
    const page = show()
    const text = words(page)
    for (const part of ['Version 2 is in the folder.', 'acme/shop', 'agents/refund', 'main', 'As commits on the branch', 'Connected by Olivia Owner on', 'Last looked at on', 'Studio hears of each push at once.', 'Look now', 'Change', 'Disconnect']) expect(text, part).toContain(part)
    expect(page).toContain('href="https://github.test/acme/shop"')
    expect(page).toContain(`href="https://github.test/acme/shop/commit/${COMMIT}"`)
    expect(page).not.toContain('data-other-files')
  })
  test('each state in words; a pull request has its link while it is open', () => {
    const request = { number: 12, url: 'https://github.test/acme/shop/pull/12', version: 3, open: true }
    expect(words(show({ state: 'working' }))).toContain('Studio is bringing the project and the folder in step.')
    expect(words(show({ version: null, commits: [] }))).toContain('Neither the folder nor the project has files yet.')
    const waiting = show({ state: 'waiting', mode: 'pull_request', request })
    expect(words(waiting)).toContain('Version 3 is waiting in pull request 12 until somebody merges it.')
    expect(words(waiting)).toContain('With a pull request')
    expect(waiting).toContain('href="https://github.test/acme/shop/pull/12"')
    expect(show({ request: { ...request, open: false } })).not.toContain('/pull/12')
    // the address of a request can be missing when the host did not say it
    expect(show({ state: 'waiting', request: { ...request, url: '' } })).not.toContain('href=""')
    expect(words(show({ state: 'stopped', problem: problem('no_right') }))).toContain('Version 2 was the last one in the folder.')
    expect(words(show({ state: 'stopped', version: null, problem: problem('no_right') }))).toContain('are not in step. Repository')
  })
  test('without a webhook it says how often it looks, with the way to the settings for who may go there', () => {
    const owner = show({ toldOfPushes: false })
    expect(words(owner)).toContain(`it looks every ${STUDIO_GIT_LIMITS.lookMinutes} minutes`)
    expect(owner).toContain('href="/o/acme-dev/settings/git"')
    expect(show({ toldOfPushes: false }, { manage: false })).not.toContain('settings/git')
  })
  test('an editor may look, and a viewer reads', () => {
    const buttons = (page: string) => [...page.matchAll(/data-git-(look|change|disconnect)=""/g)].map(([, name]) => name)
    expect(buttons(show({}, { manage: false }))).toEqual(['look'])
    expect(buttons(show({}, { edit: false, manage: false }))).toEqual([])
    expect(show({ state: 'working' })).toMatch(/<button[^>]*disabled=""[^>]*data-git-look/)
  })
  test('the commits: written, read from somebody whom Git names, and within the one of a later version', () => {
    const text = words(show({
      version: 5,
      commits: [
        { version: 5, read: link(COMMIT, 'Dana <b>'), written: link('1'.repeat(40)), within: null },
        { version: 4, read: { commit: '2'.repeat(40), url: null, author: null }, written: null, within: null },
        { version: 3, read: null, written: null, within: 5 },
      ],
    }))
    expect(text).toContain('Version 5 Read from a commit that names Dana <b>: abcdef01 Written as 11111111')
    expect(text).toContain('Version 4 Read from 22222222')
    expect(text).toContain('Version 3 Its changes are in the commit of version 5.')
  })
  test('files that are no part of the project are named, and how many more there are', () => {
    expect(words(show({ others: { total: 1, names: ['README.md'] } }))).toContain('One file in the folder is no part of the project and stays as it is: README.md.')
    expect(words(show({ others: { total: 1300, names: ['README.md', '.github/x.yml'] } }))).toContain('1,300 files in the folder are no part of the project and stay as they are: README.md, .github/x.yml, and 1,298 more.')
  })
  test('a repository that is gone has no link, and the whole repository is no empty folder', () => {
    const page = show({ folder: '', connectedBy: null, lookedAt: null, repository: { ...connection().repository, removed: true } })
    expect(page).not.toContain('href="https://github.test/acme/shop"')
    expect(words(page)).toContain('The whole repository')
    expect(words(page)).toMatch(/Connected on Dec 25, 2026[^.]*\. Studio/)
  })
})

describe('out of step', () => {
  test('every problem has a title and says what to do, and a decision has the choices of the service', () => {
    expect(Object.keys(PROBLEM_WORDS).sort()).toEqual([...STUDIO_GIT_PROBLEMS].sort())
    for (const code of STUDIO_GIT_PROBLEMS) {
      const page = stopped(problem(code))
      const { title, text } = PROBLEM_WORDS[code]
      for (const key of [title, text]) {
        expect(i18n.exists(key), key).toBe(true)
        expect(words(page)).toContain(i18n.t(key, { version: 3 }))
      }
      expect(words(page)).not.toMatch(/\{\{|studio\.git\./)
      const takes = STUDIO_GIT_DECISIONS[code] ?? []
      expect([...page.matchAll(/data-take="(\w+)"/g)].map(([, take]) => take!), code).toEqual(takes.length > 1 ? [...takes] : [])
      expect(page.includes('data-git-decide'), code).toBe(takes.length > 0)
      if (takes.length === 1) expect(words(page)).toContain('Write version 3 into the folder')
      // who may not decide reads who may
      const viewer = stopped(problem(code), false)
      expect(viewer).not.toContain('<form')
      expect(words(viewer).includes(`Somebody who may ${code === 'protected_here' ? 'release' : 'edit'} the project can decide this.`)).toBe(takes.length > 0)
    }
  })
  test('a main branch that is gone in Git can only be made again there, and another one can go here too', () => {
    const gone = problem('branch_gone', { commit: null, url: null })
    const main = stopped(gone, true, true)
    expect(main).not.toContain('data-take=')
    expect(words(main)).toContain('Make it again in Git')
    expect(words(main)).not.toContain('Delete it here too')
    const other = words(stopped(gone))
    expect(other).toContain('Make it again in Git It gets the files of version 3.')
    expect(other).toContain('Delete it here too Its tests, tries and chats go with it.')
  })

  test('the words of the host, the files with their lines, when it is tried again, and the ways to both changes', () => {
    const page = stopped(problem('not_readable', { files: [{ path: 'agents/a.yaml', line: 3, message: 'No <i> here.' }, { path: 'x.bin' }], total: 7 }))
    expect(words(page)).toContain('agents/a.yaml, line 3 No <i> here.')
    expect(words(page)).toContain('x.bin 5 more files')
    expect(words(stopped(problem('not_answering', { said: 'Bad <b>gateway</b>', retryAt: '2026-12-25T10:05:00.000Z', commit: null, url: null })))).toMatch(/The host says: Bad <b>gateway<\/b> Since .* Studio tries again on Dec 25, 2026/)
    const both = stopped(problem('both_changed', { conflicts: [], total: 0 }))
    expect(both).toContain(`href="/o/acme-dev/studio/projects/${IDS.created}/versions?from=2&amp;to=3"`)
    expect(both).toContain(`href="https://github.test/acme/shop/commit/${COMMIT}"`)
    expect(stopped(problem('request_closed'))).not.toContain('data-changed-there')
  })
  test('both changed: each place with its three values, a choice for each file when there are several, and how many are not shown', () => {
    const value = { file: 'workflows/refund.yaml', path: ['steps', 'read', 'title'], what: 'value' as const, base: 'Read', theirs: 'Read it <b>', mine: { a: 1 } }
    const one = stopped(problem('both_changed', { conflicts: [value], total: 1 }))
    expect(words(one)).toContain('steps › read › title Before Read In Studio Read it <b> In Git {"a":1}')
    expect(one).not.toContain('data-file-take')
    expect(one).not.toContain('data-more-conflicts')
    const more = stopped(problem('both_changed', { conflicts: [value, { ...value, path: [], what: 'deleted_by_me', mine: undefined }, { file: 'SKILL.md', path: ['# Intro'], what: 'comment', long: true }], total: 24 }))
    expect([...more.matchAll(/data-conflict-file="([^"]+)"/g)].map(([, file]) => file)).toEqual(['workflows/refund.yaml', 'SKILL.md'])
    expect([...more.matchAll(/data-file-take="(\w+)"/g)]).toHaveLength(4)
    expect(words(more)).toContain('The whole file Before Read In Studio Read it <b> In Git Not there')
    expect(words(more)).toContain('This is too long to show here.')
    expect(words(more)).toContain("21 more places aren't shown.")
  })
  test('a decision names what the person saw, and only the files that are otherwise', () => {
    const of = problem('both_changed')
    expect(StudioGitDecide.parse(decisionOf(of, 'studio'))).toEqual({ commit: COMMIT, version: 3, take: 'studio', files: [] })
    expect(decisionOf(of, 'studio', new Map([['a', 'git'], ['b', 'studio']])).files).toEqual([{ path: 'a', take: 'git' }])
    expect(filesInConflict({})).toEqual([])
    for (const code of STUDIO_GIT_PROBLEMS) for (const take of STUDIO_GIT_DECISIONS[code] ?? []) for (const key of Object.values(takeWords(code, take))) expect(i18n.exists(key), key).toBe(true)
  })
})

describe('the form', () => {
  const repository = (id: string, more: Partial<Repository> = {}): Repository => ({
    id, installationId: IDS.acme, provider: 'github', fullName: `acme/${id}`, defaultBranch: 'main', private: true, archived: false, htmlUrl: '', cloneUrl: '', pushedAt: null, syncedAt: AT, host: 'github.com', canPush: true, credentialState: 'valid', ...more,
  } as Repository)
  test('a folder of its own for each project, also for a name without Latin letters', () => {
    expect(['Refund a customer', '  Größe & Maß!  ', '项目', 'مشروع', 'a'.repeat(300)].map(folderFor)).toEqual(['agents/refund-a-customer', 'agents/grosse-mass', 'agents/project', 'agents/project', `agents/${'a'.repeat(40)}`])
    for (const title of ['Refund a customer', '项目', 'a'.repeat(300)]) expect(folderFault(folderFor(title))).toBeNull()
  })
  test('what people type for a folder and a branch', () => {
    expect(['agents/refunds', ' ./agents/refunds/ ', '/agents', '.', './', '/', '', '.github/agents'].map(cleanFolder)).toEqual(['agents/refunds', 'agents/refunds', 'agents', '', '', '', '', '.github/agents'])
    for (const wrong of ['a/../b', 'a//b', '.git', 'a\\b', 'a:b', 'x/.git/y']) expect(folderFault(wrong)?.key, wrong).toBe('studio.git.form.folderProblem')
    expect(folderFault('x'.repeat(STUDIO_GIT_LIMITS.folder + 1))).toEqual({ key: 'studio.git.form.tooLong', values: { max: STUDIO_GIT_LIMITS.folder } })
    for (const fine of ['', ' main ', 'release/2.0', 'größe']) expect(branchFault(fine), fine).toBeNull()
    for (const wrong of ['a b', '-x', 'a..b', 'x.lock', 'a~1']) expect(branchFault(wrong)?.key, wrong).toBe('studio.git.form.branchProblem')
    expect(branchFault('x'.repeat(STUDIO_GIT_LIMITS.branch + 1))?.key).toBe('studio.git.form.tooLong')
    // what the form sends is what the route takes
    expect(StudioGitConnect.safeParse({ repositoryId: IDS.created, folder: cleanFolder(' /agents/x/ '), mode: 'branch', history: true }).success).toBe(true)
  })
  test('repositories that cannot be used say why, and the one in use is always there', () => {
    const list = choicesOf([repository('shop'), repository('old', { archived: true }), repository('plain', { provider: 'generic', host: 'git.test' }), repository('read', { canPush: false })], null)
    expect(list.map(({ name, refused, readOnly }) => [name, refused, readOnly])).toEqual([['acme/shop', null, false], ['acme/old', 'archived', false], ['acme/plain', 'plain', false], ['acme/read', null, true]])
    expect(choicesOf([repository('shop')], connection()).map(({ id }) => id)).toEqual([IDS.created, 'shop'])
    expect(choicesOf([repository(IDS.created)], connection())).toHaveLength(1)
  })
  test('what the service refuses, in words', () => {
    const refused = (reason: string, more: object = {}) => ({ status: 409, code: 'conflict', details: { reason, ...more } })
    const say = ({ key, values }: { key: string; values?: object }) => {
      expect(i18n.exists(key), key).toBe(true)
      return String(i18n.t(key, values as never))
    }
    expect(say(connectProblem(refused('folder_taken', { project: { id: 'x', title: 'Refunds' }, folder: 'agents/refund' })))).toContain('The project “Refunds” is connected to the folder agents/refund there.')
    expect(say(connectProblem(refused('folder_taken', { project: { id: 'x', title: 'Refunds' }, folder: '' })))).toContain('connected to the whole repository')
    expect(['repository_removed', 'provider_not_supported', 'no_branch'].map((reason) => say(connectProblem(refused(reason))))).toEqual([
      expect.stringContaining("isn't connected any more"), expect.stringContaining("can't work with this repository's Git server"), expect.stringContaining('has no branch yet'),
    ])
    expect(connectProblem({ status: 403, code: 'forbidden' }).key).toBe('studio.errors.notAllowed')
    expect(say(decideProblem(refused('something_changed')))).toContain('Something changed in the meantime.')
    expect(say(decideProblem({ status: 400, code: 'validation_failed', details: { reason: 'nothing_to_take' } }))).toContain('no files that could be taken')
    expect(decideProblem({ status: 404, code: 'not_found' }).key).toBe('studio.errors.gone')
  })
})

describe('what the page asks for', () => {
  const setUp = () => {
    const server = { answer: { status: 200, body: { connection: connection() } } as Answer }
    const { fetch, requests } = fakeFetch(() => server.answer)
    const store = new GitStore(createWebPlatformClient({ onUnauthorized: () => {}, fetch }), IDS.acme, IDS.created)
    return { server, store, asked: () => requests.splice(0).map(({ method, path }) => `${method} ${path.split('/git')[1]}`) }
  }
  test('often while something is on its way, now and then otherwise, and never without a connection', () => {
    expect([lookAgainMs(null), lookAgainMs(connection({ state: 'working' })), lookAgainMs(connection())]).toEqual([null, 1_500, 15_000])
    expect([newestOf(null), newestOf(connection()), newestOf(connection({ version: null, commits: [] }))]).toEqual([0, 2, 0])
    expect(newestOf(connection({ commits: [{ version: 7, read: link(COMMIT), written: null, within: null }] }))).toBe(7)
    expect(newestOf(connection({ state: 'stopped', problem: problem('both_changed', { version: 9 }) }))).toBe(9)
  })
  test('a failed look keeps what is shown; what a person does answers with the new state, or throws', async () => {
    const { server, store, asked } = setUp()
    await store.read()
    expect(store.getSnapshot().git?.connection?.version).toBe(2)
    server.answer = errorAnswer(500, 'internal')
    await store.read()
    expect([store.getSnapshot().git?.connection?.version, store.getSnapshot().error !== null]).toEqual([2, true])
    await expect(store.look()).rejects.toMatchObject({ status: 500 })
    server.answer = { status: 200, body: { connection: connection({ state: 'working' }) } }
    await store.look()
    expect([store.getSnapshot().git?.connection?.state, store.getSnapshot().error]).toEqual(['working', null])
    asked()
    await store.decide(decisionOf(problem('folder_gone'), 'studio'))
    await store.connect({ repositoryId: IDS.created, folder: 'x' })
    server.answer = { status: 204 } as Answer
    await store.disconnect()
    expect(asked()).toEqual(['POST /decide', 'PUT ', 'DELETE '])
    expect(store.getSnapshot()).toEqual({ git: { connection: null }, error: null })
  })
  test('a decision whose answer got lost goes out again with the same key, and the next one with another', async () => {
    const keys: string[] = []
    let isAway = true
    const store = new GitStore({ call: (async (_id: string, _input: unknown, { idempotencyKey }: { idempotencyKey: string }) => {
      keys.push(idempotencyKey)
      if (isAway) throw { code: 'network' }
      return { connection: connection() }
    }) as never }, IDS.acme, IDS.created)
    const body = decisionOf(problem('folder_gone'), 'studio')
    await expect(store.decide(body)).rejects.toEqual({ code: 'network' })
    isAway = false
    await store.decide(body)
    await store.decide(body)
    expect([keys[0] === keys[1], keys[1] === keys[2], keys.every(Boolean)]).toEqual([true, false, true])
  })
  test('an answer from before a decision, that arrives after it, changes nothing', async () => {
    const waiting: ((answer: unknown) => void)[] = []
    const store = new GitStore({ call: (() => new Promise((resolve) => waiting.push(resolve))) as never }, IDS.acme, IDS.created)
    const read = store.read()
    const decided = store.decide(decisionOf(problem('folder_gone'), 'studio'))
    const during = store.read()
    waiting[1]!({ connection: connection({ state: 'working' }) })
    await decided
    waiting[0]!({ connection: connection({ state: 'stopped', problem: problem('folder_gone') }) })
    waiting[2]!({ connection: connection({ state: 'stopped', problem: problem('folder_gone') }) })
    await Promise.all([read, during])
    expect(store.getSnapshot().git?.connection?.state).toBe('working')
  })
})
