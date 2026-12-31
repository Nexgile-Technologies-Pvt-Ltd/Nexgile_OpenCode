/** What the page of a pull request works out before it draws anything (PRQ-4): lines, order, addresses, and what a refusal means. The rest runs in the browser (`e2e/cowork-pull-requests.e2e.ts`). */
import { describe, expect, test } from 'bun:test'
import { PULL_REQUEST_EXPLANATION_PROBLEMS, PULL_REQUEST_PROBLEMS, PlatformApiError, type PullRequestFile } from '@nexgile/platform-client'
import { askedOf, findPath, hashOf, isAddress, isNarrowed, listPath, NOTHING_ASKED, placeOf, pullRequestPath, soughtOf, spotOf } from '../address'
import { changedPart, codeOf, hunksOf, inOneColumn, isIn, partnersOf, piecesOf, sideBySide } from '../difference'
import { EXPLANATION_PROBLEM_KEYS, HOST_PROBLEM_KEYS, pullRequestRefusal } from '../problems'
import { isOpenAtFirst, isStepRead, namesOf, nextToRead, progressOf, stepsOf } from '../reading'

const ID = '01890000-0000-7000-8000-000000000001'

describe('the lines of a difference', () => {
  test('have their numbers on both sides, over more than one hunk', () => {
    const [first, second, ...more] = hunksOf('@@ -86,3 +86,4 @@ function pay()\n const items\n-let sum\n+const v\n+const sum\n return\n@@ -200 +201 @@\n-old\n+new')
    expect(more).toEqual([])
    expect(first!.near).toBe('function pay()')
    expect(first!.lines.map(({ kind, old, new: now, text }) => [kind, old, now, text])).toEqual([['both', 86, 86, 'const items'], ['old', 87, null, 'let sum'], ['new', null, 87, 'const v'], ['new', null, 88, 'const sum'], ['both', 88, 89, 'return']])
    expect(second!.lines.map(({ kind, old, new: now }) => [kind, old, now])).toEqual([['old', 200, null], ['new', null, 201]])
  })
  test('a line that looks like a head of the difference is a line', () => {
    const [hunk, ...more] = hunksOf('@@ -1,3 +1,2 @@\n--- a/file\n-@@ -1 +1 @@\n+++ b/file\n same')
    expect(more).toEqual([])
    expect(hunk!.lines.map(({ kind, text }) => [kind, text])).toEqual([['old', '-- a/file'], ['old', '@@ -1 +1 @@'], ['new', '++ b/file'], ['both', 'same']])
  })
  test('an empty line without its blank, an end without a line break, and a hunk that is cut', () => {
    const [hunk] = hunksOf('@@ -1,3 +1,3 @@\n a\n\n-b\n\\ No newline at end of file\n+c')
    expect(hunk!.lines.map(({ kind, text, isOpenEnd }) => [kind, text, isOpenEnd ?? false])).toEqual([['both', 'a', false], ['both', '', false], ['old', 'b', true], ['new', 'c', false]])
    expect(hunksOf('@@ -1,400 +1,400 @@\n a\n b')[0]!.lines).toHaveLength(2)
    expect(hunksOf('')).toEqual([])
    expect(hunksOf('Binary files differ')).toEqual([])
    // a file that is new, and one that is gone
    expect(hunksOf('@@ -0,0 +1 @@\n+only')[0]!.lines).toEqual([{ kind: 'new', old: null, new: 1, text: 'only' }])
    expect(hunksOf('@@ -1 +0,0 @@\n-only')[0]!.lines).toEqual([{ kind: 'old', old: 1, new: null, text: 'only' }])
  })
  test('what does not keep the promise of its head ends there', () => {
    expect(hunksOf('@@ -1,2 +1,2 @@\n a\n?what\n+b\n@@ -9 +9 @@\n-x\n+y').map(({ lines }) => lines.length)).toEqual([1, 2])
  })
  test('line ends of Windows are said only where not all lines have them', () => {
    expect(hunksOf('@@ -1,2 +1,2 @@\n a\r\n-b\r\n+c\r')[0]!.lines.map(({ text }) => text)).toEqual(['a', 'b', 'c'])
    const mixed = hunksOf('@@ -1 +1 @@\n-b\r\n+b')[0]!.lines.map(({ text }) => codeOf(text))
    expect(mixed).toEqual([[{ text: 'b', isSign: false }, { text: '\\r', isSign: true }], [{ text: 'b', isSign: false }]])
  })
  test('a sign that nobody sees is written out', () => {
    expect(codeOf('if (a\u202E) \u200Bb')).toEqual([{ text: 'if (a', isSign: false }, { text: 'U+202E', isSign: true }, { text: ') ', isSign: false }, { text: 'U+200B', isSign: true }, { text: 'b', isSign: false }])
    expect(codeOf('\tgrün 👩‍💻')).toEqual([{ text: '\tgrün 👩‍💻', isSign: false }])
  })
  test('stand side by side: what went beside what came, and nothing beside what is alone', () => {
    const [{ lines }] = hunksOf('@@ -1,5 +1,4 @@\n a\n-b\n-c\n+B\n d\n-e\n+E') as [ReturnType<typeof hunksOf>[number]]
    expect(sideBySide(lines).map((row) => [row.old?.text ?? null, row.new?.text ?? null])).toEqual([['a', 'a'], ['b', 'B'], ['c', null], ['d', 'd'], ['e', 'E']])
    expect(inOneColumn(lines).map((row) => [row.old?.text ?? null, row.new?.text ?? null])).toEqual([['a', 'a'], ['b', null], ['c', null], [null, 'B'], ['d', 'd'], ['e', null], [null, 'E']])
    expect(isIn(sideBySide(lines)[1]!, { side: 'new', from: 2, to: 2 })).toBe(true)
    expect(isIn(sideBySide(lines)[2]!, { side: 'new', from: 1, to: 9 })).toBe(false)
    expect(isIn(sideBySide(lines)[2]!, { side: 'old', from: 3, to: 3 })).toBe(true)
  })
  test('no line is a partner of another one when more came than went', () => {
    const texts = (difference: string) => [...partnersOf(hunksOf(difference)[0]!.lines)].map(([a, b]) => `${a.text}>${b.text}`)
    expect(texts('@@ -1,2 +1,2 @@\n-a\n-b\n+A\n+B')).toEqual(['a>A', 'A>a', 'b>B', 'B>b'])
    expect(texts('@@ -1,2 +1 @@\n-a\n-b\n+A')).toEqual([])
  })
  test('what changed inside a line', () => {
    const part = (a: string, b: string) => { const found = changedPart(a, b); return found && a.slice(found.from, found.to) }
    expect(part('const sum = total(a)', 'const sum = total(b)')).toBe('a')
    expect(part('const sum = total(a, v)', 'const sum = total(a)')).toBe(', v')
    // what only went has no part of its own on the other side
    expect(part('const sum = total(a)', 'const sum = total(a, v)')).toBe('')
    expect(part('let sum = 0', 'for (const i of items) {}')).toBeNull()
    expect(part('same', 'same')).toBeNull()
    // half of a sign is no sign
    expect(part('a long line with 😀 in it', 'a long line with 😁 in it')).toBe('😀')
  })
  test('ten thousand rows come in pieces', () => {
    const rows = Array.from({ length: 10_050 }, () => ({ old: null, new: null }))
    expect(piecesOf(rows).map((piece) => piece.length)).toEqual([...Array.from({ length: 100 }, () => 100), 50])
  })
})

const file = (path: string, over: Partial<PullRequestFile> = {}): PullRequestFile => ({ path, previousPath: null, status: 'modified', additions: 1, deletions: 1, without: null, quiet: null, isMoved: false, isPicture: false, digest: path, isRead: false, ...over })
const files = [file('src/total.ts', { isRead: true }), file('src/checkout.ts'), file('test/total.test.ts'), file('package-lock.json', { quiet: 'lock' }), file('docs/a.md')]
const groups = [{ kind: 'code' as const, folder: 'src', files: [0, 1] }, { kind: 'words' as const, folder: null, files: [4] }, { kind: 'tests' as const, folder: null, files: [2] }, { kind: 'quiet' as const, folder: null, files: [3] }]
const told = (...paths: string[][]) => ({ order: paths.map((own, n) => ({ name: `Step ${n}`, why: 'Because.', paths: own })) })

describe('the order to read in', () => {
  test('is the one of the service without a model', () => {
    expect(stepsOf({ files, groups }, null).map(({ kind, files: own }) => [kind, own])).toEqual([['code', [0, 1]], ['words', [4]], ['tests', [2]], ['quiet', [3]]])
  })
  test('begins with what the model said; what it forgot follows, and what needs no reading is last whatever it says', () => {
    const steps = stepsOf({ files, groups }, told(['test/total.test.ts', 'package-lock.json'], ['nowhere.ts'], ['src/checkout.ts', 'src/checkout.ts', 'test/total.test.ts']))
    expect(steps.map(({ name, kind, files: own }) => [name ?? kind, own])).toEqual([['Step 0', [2]], ['Step 2', [1]], ['code', [0]], ['words', [4]], ['quiet', [3]]])
    expect(steps.flatMap((step) => step.files).sort()).toEqual([0, 1, 2, 3, 4])
    expect(new Set(steps.map((step) => step.id)).size).toBe(steps.length)
  })
  test('how far somebody is counts what needs reading, and the next file is the first one that is not read', () => {
    expect(progressOf(files)).toEqual({ read: 1, all: 4 })
    expect(progressOf([file('a.lock', { quiet: 'lock', isRead: true })])).toEqual({ read: 1, all: 1 })
    expect(progressOf([])).toEqual({ read: 0, all: 0 })
    const steps = stepsOf({ files, groups }, null)
    expect(nextToRead(steps, files)).toBe(1)
    expect(nextToRead(steps, files.map((one) => ({ isRead: one.quiet === null })))).toBeNull()
    expect(steps.map((step) => isStepRead(step, files))).toEqual([false, false, false, false])
  })
  test('what is read, needs no reading or is very long shows its lines after a press', () => {
    expect([file('a'), file('a', { isRead: true }), file('a', { quiet: 'spaces' }), file('a', { additions: 1_501 }), file('a', { additions: null, deletions: null })].map(isOpenAtFirst)).toEqual([true, false, false, false, true])
  })
  test('two files of one name are told apart', () => {
    expect([...namesOf([file('a/index.ts'), file('b/index.ts'), file('a/total.ts')])]).toEqual([['a/index.ts', 'a/index.ts'], ['b/index.ts', 'b/index.ts'], ['a/total.ts', 'total.ts']])
  })
})

describe('the addresses', () => {
  test('of the list hold what is searched, and nothing that nobody can choose', () => {
    expect(listPath('acme dev', { view: 'waits', query: 'round & sum', sort: 'changed' })).toBe('/o/acme%20dev/agents/pull-requests?view=waits&query=round+%26+sum')
    expect(askedOf('?view=waits&query=round+%26+sum&checks=failing&review=approved&sort=age')).toEqual({ view: 'waits', repository: null, query: 'round & sum', checks: 'failing', review: 'approved', sort: 'age' })
    expect(askedOf('?view=all&repository=x&checks=red&sort=1')).toEqual(NOTHING_ASKED)
    expect([isNarrowed(NOTHING_ASKED), isNarrowed({ ...NOTHING_ASKED, view: 'mine', sort: 'age' }), isNarrowed({ ...NOTHING_ASKED, checks: 'none' })]).toEqual([false, false, true])
  })
  test('of one pull request', () => {
    expect(placeOf('')).toEqual({ at: null, isWrong: false })
    expect(placeOf(`${ID.toUpperCase()}/214/`)).toEqual({ at: { repositoryId: ID, number: 214 }, isWrong: false })
    for (const wrong of [ID, `${ID}/0`, `${ID}/x`, `${ID}/99999999999`, `${ID}/2147483648`, `${ID}/1/files`, 'x/1']) expect([wrong, placeOf(wrong)]).toEqual([wrong, { at: null, isWrong: true }])
  })
  test('of lines in it come back as they went, whatever the file is called, and hold no sign that a sign-in would drop', () => {
    for (const path of ['src/total.ts', 'a b/ü:5.ts', '100%.md', 'x#y=z.ts', '日本/値.ts']) {
      for (const lines of [null, { side: 'new' as const, from: 42, to: 43 }, { side: 'old' as const, from: 7, to: 7 }]) {
        const hash = hashOf({ path, lines })
        expect(spotOf(hash)).toEqual({ path, lines })
        expect(hash).not.toContain('=')
      }
    }
    expect(pullRequestPath('acme', ID, 214, { path: 'src/a.ts', lines: { side: 'new', from: 1, to: 3 } })).toBe(`/o/acme/agents/pull-requests/${ID}/214#src%2Fa.ts:1-3`)
    expect(['', '#', '#%E0%A4%A:3', '#a:0', '#a:9-2'].map(spotOf)).toEqual([null, null, { path: '%E0%A4%A', lines: { side: 'new', from: 3, to: 3 } }, { path: 'a', lines: null }, { path: 'a', lines: { side: 'new', from: 9, to: 9 } }])
  })
  test('of a pull request at its Git host', () => {
    expect(['https://github.com/a/b/pull/1', ' http://git.test/a/b ', 'round the sum', 'https:// x', 'javascript:alert(1)'].map(isAddress)).toEqual([true, true, false, false, false])
    expect(soughtOf(new URL(findPath('acme', 'https://github.com/a/b/pull/1?x=1&y=2'), 'https://app.test').search)).toBe('https://github.com/a/b/pull/1?x=1&y=2')
    expect(soughtOf('?view=open')).toBeNull()
  })
})

describe('what a refusal means', () => {
  const refused = (status: number, code: string, details?: unknown) => pullRequestRefusal(new PlatformApiError({ status, code, message: 'x', details, requestId: 'req_1' } as never))
  test('a newer commit says which one it is, and a switch that is off is told apart from another one', () => {
    expect(refused(409, 'conflict', { reason: 'head_moved', head: 'b'.repeat(40) }).newHead).toBe('b'.repeat(40))
    expect(refused(403, 'feature_disabled', { flag: 'cloud.pull_request_page' }).isOff).toBe(true)
    expect(refused(403, 'feature_disabled', { flag: 'cloud.ai' }).isOff).toBe(false)
    expect(refused(404, 'not_found')).toEqual({ key: 'web.pullRequests.refused.gone', isGone: true })
    expect(refused(503, 'unavailable', { reason: 'host_unavailable' }).key).toBe('web.pullRequests.refused.host')
    expect(['missing_scope', 'installation_suspended', 'gitlab_access_unavailable'].map((reason) => refused(409, 'conflict', { reason }).key)).toEqual(Array(3).fill('web.pullRequests.refused.access'))
    expect(refused(400, 'validation_failed', [{ path: 'query.url', message: 'x' }]).key).toBe('web.pullRequests.refused.address')
    expect(refused(500, 'internal')).toEqual({ key: 'web.common.unexpectedWithId', values: { requestId: 'req_1' } })
    expect(refused(401, 'unauthenticated').silent).toBe(true)
  })
  test('each reason has its words', () => {
    expect(Object.keys(HOST_PROBLEM_KEYS).sort()).toEqual([...PULL_REQUEST_PROBLEMS].sort())
    expect(Object.keys(EXPLANATION_PROBLEM_KEYS).sort()).toEqual([...PULL_REQUEST_EXPLANATION_PROBLEMS].sort())
  })
})
