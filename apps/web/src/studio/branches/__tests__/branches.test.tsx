/**
 * The branches of a project (BLD-8): their list as HTML, the words for each state, and what a name must be. In the browser, with two people and
 * two tabs: apps/web/e2e/studio/branches.e2e.ts.
 */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { STUDIO_BRANCH_LIMITS, STUDIO_BRANCH_NAME_PROBLEMS, StudioBranch, StudioBranches, studioBranchNameProblem } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { errorAnswer, fakeFetch, IDS, type Answer } from '../../../shell/__tests__/fake-fetch'
import { createWebPlatformClient } from '../../../shell/platform'
import { serverNow } from '../../../server-clock'
import { Branches, NewBranchButton } from '../Branches'
import { BranchSwitch } from '../BranchSwitch'
import ProtectedNote from '../ProtectedNote'
import { againstWords, branchProblem, lastChangeWords, nameFault } from '../words'

setupI18n()
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const words = (text: string) => text.replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replaceAll(/\s+/g, ' ')
const say = ({ key, values }: { key: string; values?: Record<string, string | number> }) => i18n.t(key, values)

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const ago = (minutes: number) => new Date(serverNow() - minutes * 60_000).toISOString()
const OLIVIA = { id: IDS.user, name: 'Olivia Owner' }
const EDDIE = { id: IDS.created, name: 'Eddie Editor' }
const MIA = { id: IDS.acme, name: 'Mia Member' }
const branch = (n: number, name: string, more: Partial<StudioBranch> = {}): StudioBranch => StudioBranch.parse({
  id: id(n), name, isMain: n === 1, version: 3, madeFrom: n === 1 ? null : { id: id(1), name: 'main', version: 2 }, madeBy: EDDIE, madeAt: ago(9_000),
  lastChange: { at: ago(5), by: EDDIE, madeBy: 'person', message: '', changedFiles: 1 }, ahead: 0, behind: 0, protected: false, mayRelease: n === 1, mayChange: true, step: null, git: null, deleted: null, ...more,
})
const MAIN = branch(1, 'main', { protected: true, lastChange: { at: ago(1_500), by: OLIVIA, madeBy: 'person', message: '', changedFiles: 1 } })
const NEXT = branch(2, 'new-form', { ahead: 4, behind: 1 })
const GIFTS = branch(3, 'gifts', { ahead: 2, lastChange: { at: ago(2_900), by: MIA, madeBy: 'person', message: '', changedFiles: 1 } })
const list = (branches: StudioBranch[], more: Partial<StudioBranches> = {}): StudioBranches => StudioBranches.parse({ branches, deleted: [], may: { change: true, rule: true }, limit: STUDIO_BRANCH_LIMITS.branches, next: null, outside: null, ...more })
const client = (answer: Answer = { status: 500 }) => createWebPlatformClient({ fetch: fakeFetch(() => answer).fetch, onUnauthorized() {} })
const show = (of: StudioBranches, here = id(2)) => html(<Branches client={client()} params={{ orgId: IDS.acme, projectId: here }} orgSlug="acme-dev" list={of} onAction={() => {}} onDone={() => {}} />)
const rowOf = (page: string, name: string) => new RegExp(`<tr[^>]*data-branch="${name}".*?</tr>`).exec(page)![0]

describe('the list', () => {
  test('says who changed what last, how far each is from the main one, which is protected, may be released, and where the person is', () => {
    const page = show(list([MAIN, NEXT, GIFTS]))
    expect(words(rowOf(page, 'main'))).toMatch(/main protected Olivia Owner, (yesterday|2 days ago) may be released/)
    expect(words(rowOf(page, 'main'))).toContain('Go there')
    expect(words(rowOf(page, 'new-form'))).toContain('new-form you are here Eddie Editor, 5 minutes ago Against main: 4 ahead, 1 behind')
    expect(words(rowOf(page, 'new-form'))).not.toContain('Go there')
    expect(words(rowOf(page, 'gifts'))).toContain('2 ahead Go there')
    expect(rowOf(page, 'gifts')).toContain(`href="/o/acme-dev/studio/projects/${id(3)}/git"`)
    expect(words(page)).toContain('Canvas, code, tests and tries of a branch are its own.')
    // somebody else, on another branch, by name
    expect(words(page)).toContain('Olivia Owner on “main” does not see your changes.')
    expect(words(show(list([{ ...MAIN, lastChange: NEXT.lastChange }, NEXT, GIFTS])))).toContain('Mia Member on “gifts” does not see your changes.')
    expect(words(show(list([{ ...MAIN, lastChange: NEXT.lastChange }, NEXT])))).not.toContain('does not see')
  })

  test('the branch where the person is goes into the next one of the way, else into the main one, and the main one into another', () => {
    const into = (of: StudioBranches, here: string) => { const page = show(of, here); const link = /<a[^>]*data-bring-into="([^"]*)"[^>]*>/.exec(page); return link && [link[1], /href="([^"]*)"/.exec(link[0])![1], (page.match(/data-bring-into/g) ?? []).length] }
    const all = [MAIN, NEXT, GIFTS]
    const address = (from: string, to: string) => `/o/acme-dev/studio/projects/${from}/git?into=${to}`
    expect(into(list(all), id(2))).toEqual(['main', address(id(2), id(1)), 1])
    expect(into(list(all, { next: id(3) }), id(2))).toEqual(['gifts', address(id(2), id(3)), 1])
    expect(into(list(all), id(1))).toEqual(['new-form', address(id(1), id(2)), 1])
    expect(into(list([MAIN]), id(1))).toBeNull()
    // the step that a branch is, by the name that the organisation gave it
    const step = (name: string) => ({ id: id(8), name, protects: true, releases: true })
    const page = show(list([{ ...MAIN, step: step('Live') }, { ...NEXT, step: step('Development') }]))
    expect([words(rowOf(page, 'main')), words(rowOf(page, 'new-form'))]).toEqual([expect.stringContaining('main protected Live'), expect.stringContaining('new-form Development you are here')])
  })

  test('one branch alone is no list of places to go: it says what a second one is for', () => {
    const page = words(show(list([branch(1, 'main')]), id(1)))
    expect(page).not.toContain('you are here')
    expect(page).not.toContain('Go there')
    expect(page).toContain('Make a second one to work on the next version while this one goes on.')
  })

  test('whoever may only look has no menu, and whoever may not change a protected one has no menu there', () => {
    expect(show(list([MAIN, NEXT], { may: { change: false, rule: false } }))).not.toContain('More for the branch')
    const editor = show(list([{ ...MAIN, mayChange: false }, NEXT], { may: { change: true, rule: false } }))
    expect(rowOf(editor, 'main')).not.toContain('More for the branch')
    expect(rowOf(editor, 'new-form')).toContain('More for the branch new-form')
  })

  test('a name is text, whatever is in it, and nothing of it is cut', () => {
    const long = `${'größer-'.repeat(27)}ende`
    const page = show(list([MAIN, branch(2, '<b>x</b>'), branch(3, long), branch(4, 'שלום/עולם-😀')]))
    expect(page).toContain('&lt;b&gt;x&lt;/b&gt;')
    expect(page).toContain(long)
    expect(page).not.toContain('truncate')
  })

  test('80 of them: a field finds one, and 50 are drawn at once', () => {
    const page = show(list([MAIN, ...Array.from({ length: 79 }, (_, n) => branch(n + 2, `fix-${n}`))]))
    expect(page).toContain('data-find-branch')
    expect([...page.matchAll(/data-branch="/g)]).toHaveLength(50)
    expect(words(page)).toContain('Show 30 more')
    expect(show(list([MAIN, NEXT, GIFTS]))).not.toContain('data-find-branch')
  })

  test('deleted ones say who deleted them and until when they can be brought back', () => {
    const gone = { ...GIFTS, deleted: { at: ago(60), by: MIA, goneAt: ago(-40_000) } }
    const page = show(list([MAIN], { deleted: [gone] }), id(1))
    expect(words(page)).toContain('One deleted branch')
    expect(words(page)).toMatch(/gifts Deleted by Mia Member on .+ It can be brought back until .+ Bring it back/)
    expect(words(show(list([MAIN], { deleted: [{ ...gone, deleted: { ...gone.deleted, by: null } }] }), id(1)))).toMatch(/gifts Deleted on /)
    expect(show(list([MAIN], { deleted: [gone], may: { change: false, rule: false } }), id(1))).not.toContain('data-bring-back')
  })

  test('the button to make one is locked when there are as many as there can be, and says so', () => {
    expect(html(<NewBranchButton onAction={() => {}} isFull={false} limit={200} />)).not.toContain('disabled=""')
    expect(html(<NewBranchButton onAction={() => {}} isFull limit={200} />)).toMatch(/disabled="" title="A project has at most 200 branches\./)
  })
})

describe('words', () => {
  test('how far a branch is from the main one', () => {
    const t = i18n.t
    expect([[4, 1], [2, 0], [0, 1_200], [0, 0]].map(([ahead, behind]) => againstWords(t, { isMain: false, ahead: ahead!, behind: behind! }))).toEqual(['4 ahead, 1 behind', '2 ahead', '1,200 behind', 'The same'])
    expect(againstWords(t, { isMain: true, ahead: 0, behind: 0 })).toBeNull()
  })
  test('who changed it last: a person, somebody through a token, Git, or an account that is gone', () => {
    const at = ago(5)
    const said = (by: StudioBranch['lastChange']['by'], madeBy: StudioBranch['lastChange']['madeBy'] = 'person') => lastChangeWords(i18n.t, { at, by, madeBy, message: '', changedFiles: 1 })
    expect(said(EDDIE)).toBe('Eddie Editor, 5 minutes ago')
    expect(said(null, 'git')).toBe('Git, 5 minutes ago')
    expect(said(null)).not.toContain('Git')
  })
  test('each thing that is wrong with a name has a sentence of its own', () => {
    const names = { empty: '', too_long: 'x'.repeat(201), space: 'a b', sign: 'a?', slash: 'a//b', dot: 'a..b', dash: '-a', lock: 'a.lock', reserved: 'HEAD', like_a_commit: 'a'.repeat(40) }
    expect(Object.keys(names).sort()).toEqual([...STUDIO_BRANCH_NAME_PROBLEMS].sort())
    const sentences = Object.entries(names).map(([problem, name]) => {
      expect(studioBranchNameProblem(name)).toBe(problem as never)
      return say(nameFault(name, [])!)
    })
    expect(new Set(sentences).size).toBe(sentences.length)
    for (const sentence of sentences) expect(sentence).toMatch(/^[A-Z].+\.$/)
  })
  test('a name that is there already, in capital letters too, or that would be a folder of another one', () => {
    expect(say(nameFault('NEW-form', [MAIN, NEXT])!)).toBe('There is a branch “new-form” already. Capital letters make no difference.')
    expect(say(nameFault('new-form/two', [MAIN, NEXT])!)).toContain('one would be the folder of the other')
    expect(nameFault('  another  ', [MAIN, NEXT])).toBeNull()
  })
  test('what the server refuses is said in words of its own', async () => {
    const problems = [
      ['name_taken', { branch: { id: id(2), name: 'next' } }, 'There is a branch “next” already.'], ['name_meets', { branch: { id: id(2), name: 'next' } }, 'There is a branch “next”. Git can’t keep both'],
      ['changed_meanwhile', {}, 'Somebody changed this meanwhile.'], ['newer_version', {}, 'Somebody saved a newer version of this branch meanwhile.'], ['has_releases', {}, 'A release from this branch is published'],
      ['protected', { branch: 'main' }, 'The branch “main” is protected: only those who may release'],
    ] as const
    for (const [reason, more, said] of problems) {
      const error = await client(errorAnswer(409, 'conflict', { reason, ...more })).call('studio.branches.list', { params: { orgId: IDS.acme, projectId: id(1) } }).catch((caught: unknown) => caught)
      expect([reason, say(branchProblem(error))]).toEqual([reason, expect.stringContaining(said)])
    }
    const full = await client(errorAnswer(409, 'limit_reached', { limit: 'studio_branches', max: 200 })).call('studio.branches.list', { params: { orgId: IDS.acme, projectId: id(1) } }).catch((caught: unknown) => caught)
    expect(say(branchProblem(full))).toBe('A project has at most 200 branches. Delete one that nobody needs.')
  })
})

describe('the bar of a project', () => {
  const of = (more: object = {}) => ({ name: 'new-form', main: id(1), isMain: false, count: 3, protected: false, mayRelease: false, mayChange: true, ...more })
  const bar = (more: object = {}) => html(<BranchSwitch client={client()} orgId={IDS.acme} orgSlug="acme-dev" projectId={id(2)} view="code" branch={of(more)} />)
  test('names the branch once there is a second one, and a project with one looks as before', () => {
    expect(words(bar())).toContain('new-form')
    expect(bar()).toContain('aria-label="Branch new-form. Go to another one"')
    expect(bar({ protected: true })).toContain('aria-label="Branch new-form, protected. Go to another one"')
    expect(bar({ count: 1 })).toBe('')
  })
  test('a protected branch says to everybody else what they can do', () => {
    const note = (isOnGit: boolean) => html(<ProtectedNote name="main" orgSlug="acme-dev" projectId={id(1)} isOnGit={isOnGit} />)
    expect(words(note(false))).toContain('Only those who may release the project change it')
    expect(note(false)).toContain(`href="/o/acme-dev/studio/projects/${id(1)}/git"`)
    expect(note(true)).not.toContain('href=')
  })
})
