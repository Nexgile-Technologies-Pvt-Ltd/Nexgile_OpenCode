/**
 * RPO-14 in the web app: what **Fixes on release branches** on the Releases page shows for each state and each role, what
 * is said about a fix, about its work item and about what closed it, the hint while nothing watches a release branch, and
 * the words of a refusal.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type PlatformErrorCode, type ReleaseFix, type ReleaseFixes } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { STATUS_KEYS } from '../../items/model'
import { ReleaseFixesView, type ReleaseFixesViewProps } from '../ReleaseFixesSection'
import { releaseFixProblem, showsReleaseFixes } from '../release-fixes'

const SHA = 'abcdef0123456789abcdef0123456789abcdef01'
const REPO = '01900000-0000-7000-8000-000000000009'
const fix = (over: Partial<ReleaseFix> = {}): ReleaseFix => ({
  id: '01900000-0000-7000-8000-000000000001',
  repositoryId: REPO,
  repository: 'acme/shop',
  provider: 'github',
  branch: 'release/5',
  alsoOn: [],
  releases: ['Version 5'],
  branchGone: false,
  mainBranch: 'main',
  commit: SHA,
  commitUrl: `https://github.com/acme/shop/commit/${SHA}`,
  answer: 'missing',
  files: [{ path: 'src/login.ts', line: 12, url: `https://github.com/acme/shop/blob/${SHA}/src/login.ts#L12`, answer: 'missing' }],
  moreFiles: 0,
  foundAt: '2026-12-20T10:00:00.000Z',
  item: null,
  closed: null,
  ...over,
})
const closed = (over: Partial<NonNullable<ReleaseFix['closed']>>): ReleaseFix =>
  fix({ id: '01900000-0000-7000-8000-000000000002', closed: { at: '2026-12-21T10:00:00.000Z', outcome: 'on_main', commit: null, commitUrl: null, by: null, reason: null, ...over } })
const branch = (over: Partial<ReleaseFixes['branches'][number]> = {}) => ({ repositoryId: REPO, gitRepositoryId: '01900000-0000-7000-8000-000000000008', branch: 'release/5', releases: ['Version 5'], gone: false, watched: true, ...over })
const list = (over: Partial<ReleaseFixes> = {}): ReleaseFixes => ({ state: 'ready', watched: true, branches: [branch()], open: [fix()], closed: [], ...over })
const nothing = () => undefined
const view = (over: Partial<ReleaseFixes> = {}, props: Partial<ReleaseFixesViewProps> = {}) =>
  render(<ReleaseFixesView view={list(over)} write automations orgSlug="acme" projectKey="NEX" onMakeItem={nothing} onClose={nothing} onOpen={nothing} {...props} />)
const actions = (html: string) => [...html.matchAll(/data-release-fix-(make-item|close|open)=""/g)].map((m) => m[1])

describe('Fixes on release branches', () => {
  test('a fix: its commit and branch, the repository, what was found on the default branch, the release, and its actions named with the commit', () => {
    const html = view()
    expect(html).toContain('data-release-fixes="1"')
    expect(html).toContain('id="release-fixes"')
    expect(textOf(html)).toContain('Commit abcdef0 on release/5 acme/shop Not on main found')
    expect(textOf(html)).toContain('Releases: Version 5')
    expect(html).toContain(`href="https://github.com/acme/shop/commit/${SHA}"`)
    expect(actions(html)).toEqual(['make-item', 'close'])
    for (const action of ['Make a work item', 'Not needed', 'Show files']) expect(html).toContain(`aria-label="${action}: commit abcdef0"`)
    // the same change on another release branch too; a branch that is gone; an answer nobody can give; a default branch nobody named
    const other = textOf(view({ open: [fix({ alsoOn: ['release/4'], branchGone: true, answer: 'unclear', mainBranch: null, releases: [] })] }))
    expect(other).toContain('The code on the default branch is different, please look')
    expect(other).toContain('also on release/4')
    expect(other).toContain('the branch was deleted')
    expect(other).not.toContain('Releases:')
    // a host whose pages are not known: no dead link
    expect(view({ open: [fix({ commitUrl: null })] })).not.toContain('target="_blank"')
  })

  test('who may not write work items reads the list without its actions', () => {
    const read = view({ open: [fix()], closed: [closed({ outcome: 'not_needed', by: 'Ada', reason: 'Written again' })] }, { write: false })
    expect(actions(read)).toEqual([])
    expect(textOf(read)).toContain('Not on main')
  })

  test('a fix with a work item links it, shows its status, and is not offered another', () => {
    const html = view({ open: [fix({ item: { key: 'NEX-41', title: 'Bring fix abcdef0 to main', status: 'in_progress' } })] })
    expect(html).toContain('href="/o/acme/specs/NEX/items/NEX-41"')
    expect(textOf(html)).toContain(`NEX-41: Bring fix abcdef0 to main · ${en(STATUS_KEYS.in_progress)}`)
    expect(actions(html)).toEqual(['close'])
    // a status this build does not know leaves its words out
    expect(textOf(view({ open: [fix({ item: { key: 'NEX-41', title: 'T', status: 'later' } })] }))).not.toContain('later')
  })

  test('nothing for a project that names no release branch, and with the switch off; a list without a fix says so', () => {
    expect(view({ state: 'off', watched: false, branches: [], open: [] })).toBe('')
    expect(view({ watched: false, branches: [], open: [] })).toBe('')
    expect(showsReleaseFixes(list({ watched: false, branches: [], open: [], closed: [closed({})] }))).toBe(true)
    expect(textOf(view({ open: [] }))).toContain('No fix is missing on the default branch.')
    expect(view({ open: [] })).not.toContain('data-release-fixes-not-watched')
  })

  test('while no automation watches: which branches, and the way there for who may change it; a deleted branch is not named', () => {
    const no = { watched: false }
    const two = [branch(no), branch({ ...no, branch: 'release/4' }), branch({ ...no, branch: 'release/3', gone: true }), branch({ ...no, repositoryId: '01900000-0000-7000-8000-000000000007' })]
    const html = view({ watched: false, branches: two, open: [] })
    expect(textOf(html)).toContain('No automation checks release/5, release/4, the branches that the releases of this project name.')
    expect(html).toContain('href="/o/acme/specs/NEX/automations"')
    expect(textOf(html)).not.toContain('No fix is missing')
    expect(view({ ...no, branches: [branch(no)], open: [] }, { automations: false })).not.toContain('/automations"')
    expect(textOf(view({ watched: false, branches: [], open: [fix()] }))).toContain('No automation checks release branches now, so new fixes are not found.')
    // some are watched and one is not: only that one is named
    const some = textOf(view({ branches: [branch(), branch({ ...no, branch: 'release/4' })], open: [] }))
    expect(some).toContain('No automation checks release/4, a branch that a release of this project names.')
    expect(some).toContain('No fix is missing on the default branch.')
  })

  test('the closed fixes are behind a button', () => {
    const html = view({ open: [], closed: [closed({ commit: SHA })] })
    expect(html).toContain('data-release-fixes-show-closed="1"')
    expect(html).toContain('aria-expanded="false"')
    expect(html).not.toContain('data-release-fix-closed')
    expect(view({ closed: [] })).not.toContain('show-closed')
  })

  test('what an action did, said in place of the row; names of the repository are text, never markup', () => {
    const made = view({}, { done: { kind: 'item', commit: SHA, item: 'NEX-41' } })
    expect(textOf(made)).toContain('A work item was made for the fix of commit abcdef0. Open NEX-41')
    expect(made).toContain('href="/o/acme/specs/NEX/items/NEX-41"')
    expect(textOf(view({ open: [] }, { done: { kind: 'closed', commit: SHA } }))).toContain('The fix of commit abcdef0 left the list.')
    expect(textOf(view({}, { done: { kind: 'opened', commit: SHA } }))).toContain('is on the list again.')
    expect(view({ open: [fix({ branch: 'release/<img src=x onerror=alert(1)>', releases: ['<b>5</b>'] })] })).not.toMatch(/<img|<b>/)
  })
})

describe('an action that was refused', () => {
  test('a refusal says that the list was read again when the fix changed or is gone', () => {
    const refused = (status: number, code: PlatformErrorCode) => releaseFixProblem(new PlatformApiError({ status, code, message: code, requestId: 'r' }))
    expect(refused(409, 'conflict')).toEqual({ key: 'specs.releaseFixes.errors.conflict', gone: true })
    expect(refused(404, 'not_found')).toMatchObject({ key: 'specs.releaseFixes.errors.gone', gone: true })
    expect(refused(403, 'forbidden').gone).toBeFalsy()
  })
})
