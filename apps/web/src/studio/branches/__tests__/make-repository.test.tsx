/**
 * Making a repository, and the branches of the repository (BLD-8): what the page says for each state, each right and each refusal. In the browser,
 * with the made-up GitHub: apps/web/e2e/studio/branches-git.e2e.ts.
 */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { STUDIO_BRANCH_OUTSIDE_WHY, STUDIO_GIT_NOT_MADE, STUDIO_GIT_RIGHTS, StudioBranch, StudioBranches, StudioGitOwner, type StudioBranchOutside } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { errorAnswer, fakeFetch, IDS, type Answer } from '../../../shell/__tests__/fake-fetch'
import { createWebPlatformClient } from '../../../shell/platform'
import { Branches } from '../Branches'
import { firstOwner, keyOf, makeProblem, notMade, ownerName, repositoryFor, repositoryNameFault, RIGHTS } from '../make-repository'
import { branchProblem, goneWords, outsideWords } from '../words'

setupI18n()
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const words = (text: string) => text.replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&amp;', '&').replaceAll(/\s+/g, ' ')
const say = ({ key, values }: { key: string; values?: Record<string, string | number> }) => i18n.t(key, values)
const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const AT = '2026-12-29T10:00:00.000Z'
const client = (answer: Answer = { status: 500 }) => createWebPlatformClient({ fetch: fakeFetch(() => answer).fetch, onUnauthorized() {} })
const refusal = (status: number, code: string, details: Record<string, unknown>) =>
  client(errorAnswer(status, code, details)).call('studio.branches.list', { params: { orgId: IDS.acme, projectId: id(1) } }).catch((caught: unknown) => caught)

const place = (more: Partial<StudioGitOwner> = {}): StudioGitOwner => StudioGitOwner.parse({ connectionId: id(9), provider: 'github', host: 'github.com', owner: 'acme', right: 'github_repository_creation', sees: null, problem: null, ...more })

describe('where a repository is made', () => {
  test('the first place that can make one is chosen, or the first one at all, which says why it cannot', () => {
    const [no, yes] = [place({ owner: 'a', problem: 'no_right' }), place({ owner: 'b' })]
    expect(firstOwner([no, yes])).toBe(yes)
    expect(firstOwner([no])).toBe(no)
    expect(firstOwner([])).toBeNull()
  })
  test('the host stands behind the name only when there are several, and two tokens for one owner are two places', () => {
    const [here, there] = [place(), place({ provider: 'gitlab', host: 'gitlab.acme.test', right: 'gitlab_api' })]
    expect(ownerName(here, [here])).toBe('acme')
    expect([here, there].map((one) => ownerName(one, [here, there]))).toEqual(['acme (github.com)', 'acme (gitlab.acme.test)'])
    expect(keyOf(here)).not.toBe(keyOf(place({ connectionId: id(8) })))
  })
  test('each right is called what it is called over there', () => {
    const sentences = STUDIO_GIT_RIGHTS.map((right) => i18n.t(RIGHTS[right]))
    expect(new Set(sentences).size).toBe(STUDIO_GIT_RIGHTS.length)
    for (const [right, name] of [['github_repository_creation', 'Repository creation'], ['gitlab_api', 'api'], ['azure_create_repository', 'Create repository'], ['bitbucket_repository_admin', 'Repositories: Admin'], ['bitbucket_project_admin', 'Project admin']] as const) {
      expect(i18n.t(RIGHTS[right])).toContain(`“${name}”`)
    }
  })
  test('each reason why there is none has a sentence of its own, and a missing right is named in it', () => {
    const said = STUDIO_GIT_NOT_MADE.map((why) => say(notMade(i18n.t, why, place(), 'refund')))
    expect(new Set(said).size).toBe(STUDIO_GIT_NOT_MADE.length)
    for (const sentence of said) expect(sentence).toMatch(/^[A-Z“a].+\.$/)
    for (const sentence of said) expect(sentence).not.toMatch(/\{\{|studio\./)
    for (const right of STUDIO_GIT_RIGHTS) expect(say(notMade(i18n.t, 'no_right', place({ right })))).toContain(i18n.t(RIGHTS[right]))
  })
  test('what the host refuses is said with its own words, and what everybody can refuse as everywhere', async () => {
    const problem = async (status: number, code: string, details: Record<string, unknown>) => makeProblem(i18n.t, await refusal(status, code, details), place(), 'refund')
    for (const why of STUDIO_GIT_NOT_MADE) expect(await problem(409, 'conflict', { reason: why, right: 'github_repository_creation', said: 'No.' })).toMatchObject({ why, said: 'No.', ...notMade(i18n.t, why, place(), 'refund') })
    expect((await problem(409, 'conflict', { reason: 'name_taken' })).said).toBeUndefined()
    expect(say(await problem(503, 'unavailable', { reason: 'git_host_unavailable' }))).toContain('nothing is connected yet')
    expect(say(await problem(409, 'conflict', { reason: 'already_connected', repository: 'acme/shop' }))).toContain('acme/shop')
    expect(say(await problem(409, 'conflict', { reason: 'main_decides' }))).toContain('The main branch says')
    expect(say(await problem(409, 'conflict', { reason: 'folder_taken', project: { title: 'Orders' }, folder: 'agents' }))).toContain('Orders')
    expect((await problem(403, 'forbidden', {})).key).toBe('studio.errors.notAllowed')
  })
  test('names: one that all hosts take, made from the title when it has Latin letters', () => {
    expect(repositoryFor('Refund a customer')).toBe('refund-a-customer')
    expect(repositoryFor('Kündigung prüfen')).toMatch(/^[a-z-]+$/)
    expect(repositoryFor('退款')).toBe('')
    for (const good of ['refund', 'Refund_2.0', 'a', 'x'.repeat(100), ' refund ']) expect([good, repositoryNameFault(good)]).toEqual([good, null])
    for (const [bad, said] of [['', 'Write a name.'], ['x'.repeat(101), 'at most 100'], ['a b', 'Use letters'], ['größe', 'Use letters'], ['-a', 'Use letters'], ['a.git', 'Use letters'], ['a/b', 'Use letters'], ['<b>', 'Use letters']] as const) {
      expect([bad, say(repositoryNameFault(bad)!)]).toEqual([bad, expect.stringContaining(said)])
    }
  })
})

const branch = (n: number, name: string, git: StudioBranch['git'], more: Partial<StudioBranch> = {}): StudioBranch => StudioBranch.parse({
  id: id(n), name, isMain: n === 1, version: 3, madeFrom: n === 1 ? null : { id: id(1), name: 'main', version: 2 }, madeBy: null, madeAt: AT,
  lastChange: { at: AT, by: null, madeBy: 'git', message: '', changedFiles: 1 }, ahead: 0, behind: 0, protected: false, mayRelease: n === 1, mayChange: true, step: null, deleted: null, git, ...more,
})
const MAIN = branch(1, 'main', { branch: 'main', state: 'in_step' })
const outside = (branches: StudioBranchOutside[], more: Partial<NonNullable<StudioBranches['outside']>> = {}) => ({ repository: 'acme/shop', lookedAt: AT, more: false, branches, ...more })
const only = (name: string, why: StudioBranchOutside['why'] = 'same'): StudioBranchOutside => ({ name, commit: 'abcdef0123456789abcdef0123456789abcdef01', url: `https://github.test/acme/shop/commit/abcdef01`, why })
const list = (branches: StudioBranch[], more: Partial<StudioBranches> = {}) => StudioBranches.parse({ branches, deleted: [], may: { change: true, rule: true }, limit: 200, next: null, outside: null, ...more })
const show = (of: StudioBranches) => html(<Branches client={client()} params={{ orgId: IDS.acme, projectId: id(1) }} orgSlug="acme-dev" list={of} onAction={() => {}} onDone={() => {}} />)
const rowOf = (page: string, name: string) => new RegExp(`<tr[^>]*data-branch="${name}".*?</tr>`).exec(page)![0]

describe('the branches of the repository', () => {
  test('a branch says where it is in Git only when there is something to say', () => {
    const page = show(list([MAIN, branch(2, 'next', { branch: 'next', state: 'working' }), branch(3, 'old-letters', { branch: 'old-letters', state: 'gone' }), branch(4, 'fix', { branch: 'fix/limits', state: 'waiting' }), branch(5, 'far', { branch: 'far', state: 'stopped' }), branch(6, 'here', null)]))
    expect(words(rowOf(page, 'old-letters'))).toContain('old-letters gone over there')
    expect(words(rowOf(page, 'fix'))).toContain('waits for its pull request In Git: fix/limits')
    expect(words(rowOf(page, 'far'))).toContain('not in step with Git')
    for (const name of ['main', 'next', 'here']) {
      expect(rowOf(page, name)).not.toContain('data-in-git-state')
      expect(rowOf(page, name)).not.toContain('data-called-in-git')
    }
    expect(words(page)).toContain('“old-letters” is gone over there. It stays here until somebody decides.')
  })
  test('of many that are gone, three are named', () => {
    const gone = (count: number) => Array.from({ length: count }, (_, n) => branch(n + 2, `b${n}`, { branch: `b${n}`, state: 'gone' }))
    expect(goneWords(i18n.t, [MAIN])).toBe('')
    expect(goneWords(i18n.t, gone(2))).toBe('“b0” and “b1” are gone over there. They stay here until somebody decides.')
    expect(goneWords(i18n.t, gone(5))).toBe('“b0”, “b1”, “b2”, and 2 more are gone over there. They stay here until somebody decides.')
  })
  test('those that are in Git alone say why, and can be taken in by who may change branches', () => {
    const all = STUDIO_BRANCH_OUTSIDE_WHY.map((why) => only(`b-${why}`, why))
    const page = show(list([MAIN], { outside: outside(all) }))
    expect(words(page)).toContain(`${all.length} branches only in Git`)
    for (const why of STUDIO_BRANCH_OUTSIDE_WHY) expect(words(page)).toContain(`b-${why} ${i18n.t(outsideWords(why))}`)
    expect(new Set(STUDIO_BRANCH_OUTSIDE_WHY.map((why) => i18n.t(outsideWords(why)))).size).toBe(all.length)
    expect([...page.matchAll(/data-take-in=""/g)]).toHaveLength(all.length)
    expect(page).toContain('aria-label="Work on it here: the branch b-same"')
    expect(show(list([MAIN], { outside: outside(all), may: { change: false, rule: false } }))).not.toContain('data-take-in')
    // as many as there can be: nothing more comes in
    expect(show(list([MAIN], { outside: outside(all), limit: 1 }))).toMatch(/disabled=""[^>]*data-take-in|data-take-in=""[^>]*disabled=""/)
  })
  test('nothing is said when there is none, and that the look goes on when it does', () => {
    expect(show(list([MAIN]))).not.toContain('data-only-in-git')
    expect(show(list([MAIN], { outside: outside([]) }))).not.toContain('data-only-in-git')
    expect(words(show(list([MAIN], { outside: outside([], { more: true }) })))).toContain('There can be more')
  })
  test('a thousand of them: 50 are drawn at once, and the field of the list finds them too', () => {
    const page = show(list([MAIN], { outside: outside(Array.from({ length: 1_000 }, (_, n) => only(`topic/${n}`))) }))
    expect([...page.matchAll(/data-in-git="/g)]).toHaveLength(50)
    expect(words(page)).toContain('Show 50 more')
    expect(page).toContain('data-find-branch')
  })
  test('one that is here already is said with its name here', async () => {
    expect(say(branchProblem(await refusal(409, 'conflict', { reason: 'is_there', branch: { id: id(2), name: 'next' } })))).toBe('This branch is here already. It is called “next”.')
  })
})
