/** SCP-4: what the release pages say and send: problems, groups of documents, the form, the comparison's words. */
import { describe, expect, test } from 'bun:test'
import { CreateReleaseBody, PlatformApiError, RELEASE_LIMITS, RELEASE_WARNINGS, Release, ReleaseCompare, ReleaseContents } from '@nexgile/platform-client'
import { en } from '../../__tests__/fixtures'
import { branchMissing, changeKeys, compareSides, documentGroups, emptyRelease, filterGroups, refFault, releaseBody, releaseFaults, problemAfterChange, releaseProblem, releaseValues, requirementGroups, retryUnlessGone, sameEverywhere, scopeOf, taggedCode, WARNING_KEYS, warningsOf, type ReleaseValues } from '../model'
import { check, compare, contents, documentChange, documents, held, release, requirementChange, specs, uid } from './fixtures'

const failed = (status: number, code: string, details?: Record<string, unknown>) => new PlatformApiError({ status, code, message: 'no', ...(details ? { details } : {}) } as ConstructorParameters<typeof PlatformApiError>[0])
const values = (over: Partial<ReleaseValues> = {}): ReleaseValues => ({ ...emptyRelease(), name: 'June', ...over })

test('a branch is missing when no name is the same, and unknown while more names start with it', () => {
  const page = (names: string[], nextCursor: string | null = null) => ({ items: names.map((name) => ({ name })), nextCursor })
  expect(branchMissing(page([]), 'release/5')).toBe(true)
  expect(branchMissing(page(['Release/5', 'release/50']), 'release/5')).toBe(true)
  expect(branchMissing(page(['release/5', 'release/50']), 'release/5')).toBe(false)
  expect(branchMissing(page(['release/50'], 'more'), 'release/5')).toBe(false)
})

test('#1117: the tags and commits of Git hosts are looked up, when they are written as one', () => {
  const named = values({ repositories: new Map([[uid(1), { refType: 'tag', ref: ' v5 ' }], [uid(2), { refType: 'commit', ref: 'deadbeef' }], [uid(3), { refType: 'commit', ref: 'dead' }], [uid(4), { refType: 'branch', ref: 'main' }], [uid(5), { refType: 'tag', ref: 'version-2' }]]) })
  expect(taggedCode(named, [1, 2, 3, 4].map((n) => ({ id: uid(n) })))).toEqual([{ repositoryId: uid(1), refType: 'tag', ref: 'v5' }, { repositoryId: uid(2), refType: 'commit', ref: 'deadbeef' }])
  expect(taggedCode(values(), [])).toEqual([])
})

test('of two releases the older one is the state before, whichever page the comparison starts from', () => {
  const june = { id: uid(1), frozenAt: '2026-06-30T10:00:00.000Z' }
  const july = { id: uid(2), frozenAt: '2026-07-31T10:00:00.000Z' }
  const all = { status: 'ready' as const, value: [july, june] }
  expect(compareSides(june, july.id, all)).toEqual({ from: june.id, to: july.id, reversed: false })
  expect(compareSides(july, june.id, all)).toEqual({ from: june.id, to: july.id, reversed: true })
  // the project now is always after; nothing is asked while the other side's time is not known, and one that is not found stays as asked
  expect(compareSides(july, null, { status: 'loading' })).toEqual({ from: july.id, to: null, reversed: false })
  expect(compareSides(july, june.id, { status: 'loading' })).toBeNull()
  expect(compareSides(null, june.id, all)).toBeNull()
  expect(compareSides(july, uid(9), all)).toEqual({ from: july.id, to: uid(9), reversed: false })
  expect(compareSides(july, june.id, { status: 'error', error: new Error('no') })).toEqual({ from: july.id, to: june.id, reversed: false })
})

test('the test data is what the API answers', () => {
  expect(Release.safeParse(release()).error).toBeUndefined()
  expect(ReleaseContents.safeParse(contents()).error).toBeUndefined()
  expect(ReleaseCompare.safeParse(compare()).error).toBeUndefined()
})

describe('problems', () => {
  test('each refusal of the release routes has words of its own', () => {
    // "This name is taken" stood under the field while the person typed another name
    const taken = releaseProblem(failed(409, 'release_name_taken'))
    expect(problemAfterChange(taken, 'name')).toBeNull()
    expect(problemAfterChange(taken, 'date')).toBe(taken)
    expect(releaseProblem(failed(409, 'release_name_taken'))).toEqual({ key: 'specs.releases.errors.nameTaken', field: 'name' })
    expect(releaseProblem(failed(409, 'version_conflict'))).toEqual({ key: 'specs.releases.errors.versionConflict', stale: true })
    expect(releaseProblem(failed(409, 'release_frozen')).stale).toBe(true)
    // a plan that somebody froze while its "Delete" was open: what goes with it now is another thing
    expect(releaseProblem(failed(409, 'version_conflict', { current: { state: 'frozen' } }))).toEqual({ key: 'specs.releases.errors.frozenMeanwhile', stale: true })
    expect(releaseProblem(failed(409, 'version_conflict', { current: { state: 'planned' } })).key).toBe('specs.releases.errors.versionConflict')
    expect(releaseProblem(failed(409, 'release_blocked')).key).toBe('specs.releases.errors.blocked')
    expect(releaseProblem(failed(409, 'release_not_frozen')).key).toBe('specs.releases.errors.notFrozen')
    expect(releaseProblem(failed(403, 'feature_disabled')).key).toBe('specs.releases.errors.turnedOff')
    const said = releaseProblem(failed(422, 'limit_reached', { limit: 'frozen_releases_per_project', max: 200 }))
    expect(en(said.key, said.values)).toContain('200')
    const secret = releaseProblem(failed(422, 'secret_in_export', { path: 'steering/tech.md' }))
    expect(en(secret.key, secret.values)).toContain('steering/tech.md')
    const onLine = releaseProblem(failed(422, 'secret_in_export', { path: 'api/orders.json', line: 28_537, kind: 'an AWS access key' }))
    expect(en(onLine.key, onLine.values)).toContain('api/orders.json holds what looks like a password or key on line ')
  })

  test('something that is not there has no Retry; a cut connection has', () => {
    const retry = () => undefined
    expect(retryUnlessGone(failed(404, 'not_found'), retry)).toBeUndefined()
    expect(retryUnlessGone(new TypeError('Failed to fetch'), retry)).toBe(retry)
  })
})

describe('the documents of a release', () => {
  test('the feature tree, the project documents, each spec, then the skills', () => {
    const groups = documentGroups(documents, specs)
    expect(groups.map((g) => g.title ?? en(g.labelKey!))).toEqual(['Features', 'Product and steering', 'Checkout', 'Skills'])
    expect(groups[0]!.documents.map((d) => [d.document.title, d.depth])).toEqual([['Payments', 0], ['Cards', 1]])
    expect(groups[2]!.documents.map((d) => d.document.kind)).toEqual(['requirements', 'design', 'contract'])
    expect(groups[2]!.spec).toBe(specs[0]!)
  })

  test('a feature whose parent the release does not hold is at the top, and a circle of parents loses nothing', () => {
    const alone = documentGroups([held(1, { kind: 'feature', parentId: uid(77) })], [])
    expect(alone[0]!.documents.map((d) => d.depth)).toEqual([0])
    const circle = documentGroups([held(1, { kind: 'feature', parentId: uid(2) }), held(2, { kind: 'feature', parentId: uid(1) })], [])
    expect(circle.flatMap((g) => g.documents.map((d) => d.document.documentId)).sort()).toEqual([uid(1), uid(2)])
  })

  test('the filter finds a document by title or name and a spec by its title, in any case', () => {
    const groups = documentGroups(documents, specs)
    const found = (words: string) => filterGroups(groups, words).flatMap((g) => g.documents.map((d) => d.document.title))
    expect(found('  TECH ')).toEqual(['Tech stack'])
    expect(found('check')).toEqual(['Requirements', 'Design', 'orders.yaml'])
    expect(found('nothing like it')).toEqual([])
    expect(filterGroups(groups, ' ')).toEqual(groups)
  })
})

describe('the form', () => {
  test('a new release and a planned one go to the API as it reads them', () => {
    const body = releaseBody(values({ name: '  June 😀 ', note: ' agreed ', date: '2027-06-30', scope: 'features', featureIds: new Set([uid(14)]), specIds: new Set([uid(50)]), repositories: new Map([[uid(3), { refType: 'tag', ref: ' v2.0 ' }]]) }))
    expect(body).toEqual({ name: 'June 😀', kind: 'baseline', date: '2027-06-30', note: 'agreed', scope: { type: 'features', featureIds: [uid(14)] }, repositories: [{ repositoryId: uid(3), refType: 'tag', ref: 'v2.0' }] })
    expect(CreateReleaseBody.safeParse(body).success).toBe(true)
    const planned = release({ state: 'planned', note: 'agreed', scope: { type: 'specs', specIds: [uid(50)] } })
    expect(releaseBody(releaseValues(planned))).toEqual({ name: 'June 2027', kind: 'baseline', date: null, note: 'agreed', scope: { type: 'specs', specIds: [uid(50)] }, repositories: [] })
    expect(scopeOf(values())).toEqual({ type: 'project' })
  })

  test('what the API would refuse is said first, and what it takes is not', () => {
    const fields = (v: Partial<ReleaseValues>) => releaseFaults(values(v)).map((f) => f.key.split('.').pop())
    expect(fields({})).toEqual([])
    expect(fields({ name: '   ' })).toEqual(['nameMissing'])
    expect(fields({ name: 'x'.repeat(RELEASE_LIMITS.nameChars) })).toEqual([])
    expect(fields({ name: 'x'.repeat(RELEASE_LIMITS.nameChars + 1) })).toEqual(['nameTooLong'])
    expect(fields({ note: 'x'.repeat(RELEASE_LIMITS.noteChars + 1) })).toEqual(['noteTooLong'])
    expect(fields({ scope: 'features' })).toEqual(['featuresMissing'])
    expect(fields({ scope: 'specs' })).toEqual(['specsMissing'])
    expect(fields({ scope: 'specs', specIds: new Set(Array.from({ length: RELEASE_LIMITS.scopeIds + 1 }, (_, i) => uid(i))) })).toEqual(['scopeTooMany'])
    expect(releaseFaults(values({ repositories: new Map([[uid(3), { refType: 'branch', ref: '' }]]) }))).toEqual([{ field: 'repositories', key: 'specs.releases.form.refMissing', repositoryId: uid(3) }])
  })

  test('a branch, tag or commit is judged as the API judges it', () => {
    const refs: Array<['branch' | 'tag' | 'commit', string]> = [
      ['branch', 'main'], ['branch', 'feature/a-b'], ['tag', 'v2.0'], ['branch', '-x'], ['branch', 'a..b'], ['branch', 'a b'], ['branch', 'a/'], ['tag', 'a.lock'], ['branch', 'x'.repeat(RELEASE_LIMITS.refChars)],
      ['branch', 'x'.repeat(RELEASE_LIMITS.refChars + 1)], ['commit', 'abcdef1'], ['commit', 'ABCDEF1'], ['commit', 'abc'], ['commit', 'f'.repeat(64)], ['commit', 'f'.repeat(65)], ['branch', 'ветка'],
    ]
    for (const [refType, ref] of refs) {
      const taken = CreateReleaseBody.safeParse({ name: 'June', kind: 'baseline', repositories: [{ repositoryId: uid(3), refType, ref }] }).success
      expect([refType, ref, refFault(refType, ref) === null]).toEqual([refType, ref, taken])
    }
  })

  test('the warnings of a freeze, each with its count and whether it stops it', () => {
    expect(warningsOf(check())).toEqual([])
    const warned = warningsOf(check({ pendingSuggestions: 1, unapprovedPhases: 3, blockedBy: ['unapprovedPhases'] }))
    expect(warned).toEqual([{ warning: 'pendingSuggestions', count: 1, stops: false }, { warning: 'unapprovedPhases', count: 3, stops: true }])
    for (const w of RELEASE_WARNINGS) expect(en(WARNING_KEYS[w], { count: 2 })).toMatch(/^2 /)
  })
})

describe('the comparison', () => {
  test('a document says each thing that happened to it', () => {
    const words = (over: Parameters<typeof documentChange>[0]) => changeKeys(documentChange(over)).map((k) => en(k))
    expect(words({ change: 'added' })).toEqual(['Added'])
    expect(words({ change: 'removed' })).toEqual(['Removed'])
    expect(words({ text: false, renamed: true })).toEqual(['Renamed'])
    expect(words({ renamed: true, moved: true })).toEqual(['Renamed', 'New text', 'Moved'])
  })

  test('requirements stand under their document, in the order they came', () => {
    const loose = requirementChange({ documentId: uid(14), spec: null, id: '9' })
    const groups = requirementGroups({ documents: [documentChange(), documentChange({ documentId: uid(14), title: 'Payments', spec: null })], requirements: [requirementChange(), loose, requirementChange({ id: '2' })] })
    expect(groups.map((g) => [g.title, g.changes.map((c) => c.id)])).toEqual([['Checkout', ['1', '2']], ['Payments', ['9']]])
  })

  test('the same everywhere only when no document and no approval differs', () => {
    const none = { documents: { added: 0, removed: 0, changed: 0, unchanged: 4 }, requirements: { added: 0, removed: 0, changed: 0, renumbered: 0 }, approvals: { gained: 0, lost: 0 } }
    expect(sameEverywhere(compare({ counts: none }))).toBe(true)
    expect(sameEverywhere(compare({ counts: { ...none, approvals: { gained: 0, lost: 1 } } }))).toBe(false)
    expect(sameEverywhere(compare())).toBe(false)
  })
})
