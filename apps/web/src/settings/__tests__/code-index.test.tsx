/** WIS-1: the card "Index of your code" (`settings/code-index/`): how it stands with each repository in words, what can be chosen, and asking for several one after the other. */
import { describe, expect, test } from 'bun:test'
import { createElement, Fragment } from 'react'
import { HOSTED_CODE_ERRORS, HOSTED_CODE_FILTERS, HOSTED_CODE_STATES, HOSTED_CODE_STEPS, HostedCodeIndex, PlatformApiError } from '@nexgile/platform-client'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import { codeIndexColumns, type Choosing } from '../code-index/code-index-columns'
import { askEach, codeIndexProblem, countOf, ERRORS, FILTERS, filtersOf, isRemovable, markOf, notesOf, rereadMs, totalOf } from '../code-index/code-index-model'

const NOW = Date.parse('2026-12-31T12:00:00.000Z')
const SHA = '9f3ab21c5d6e7f8091a2b3c4d5e6f708192a3b4c'
const t = en
const INDEX = { commit: SHA, commitUrl: `https://github.com/acme/shop/commit/${SHA}`, pushedAt: '2026-12-31T11:57:00.000Z', builtAt: '2026-12-31T11:58:00.000Z', files: 1_234, filesTotal: 1_234, bytes: 36 * 1024 * 1024, hasGraph: true }
const row = (over: Partial<HostedCodeIndex> = {}): HostedCodeIndex => HostedCodeIndex.parse({
  repositoryId: '0199c0de-0000-7000-8000-000000000001', fullName: 'acme/shop-demo', htmlUrl: 'https://github.com/acme/shop', state: 'ready', choice: null, step: null, index: INDEX, isBehind: false,
  error: null, graphError: null, againAt: null, ...over,
})
const none: Partial<HostedCodeIndex> = { index: null }
const shown = (one: HostedCodeIndex, choosing: Choosing | null = null) => render(createElement(Fragment, null, codeIndexColumns(NOW, t, choosing).map((column) => createElement('div', { key: column.key, 'data-column': column.key }, column.cell(one)))))
const cell = (one: HostedCodeIndex, key: string) => textOf(render(createElement(Fragment, null, codeIndexColumns(NOW, t, null).find((column) => column.key === key)!.cell(one)))).trim()

describe('a repository in the table', () => {
  test('ready: name, commit with its page, age and size, and nothing else', () => {
    const html = shown(row())
    expect(cell(row(), 'repository')).toStartWith('acme/shop-demo')
    expect(cell(row(), 'commit')).toBe('9f3ab21')
    expect(html).toContain(`href="https://github.com/acme/shop/commit/${SHA}" target="_blank" rel="noreferrer"`)
    expect(cell(row(), 'age')).toBe('2 minutes ago')
    expect(cell(row(), 'size')).toBe('36.0 MB')
    expect(html).toContain('title="1,234 files"')
    expect(html).not.toContain('data-code-index-state')
    expect(html).not.toContain('data-code-index-notes')
    expect(html).not.toContain('<input')
  })

  test('without the address of the commit there is no link', () => {
    const unknown = row({ index: { ...INDEX, commitUrl: null } })
    expect(shown(unknown)).not.toContain('<a ')
    expect(cell(unknown, 'commit')).toBe('9f3ab21')
  })

  test('failed: why, in the place of the commit; with the index of before both stand there', () => {
    const large = row({ ...none, state: 'failed', error: 'too_large' })
    expect(cell(large, 'commit')).toBe('Failed: too large')
    expect(shown(large)).toContain('data-code-index-state="failed"')
    expect([cell(large, 'age'), cell(large, 'size')]).toEqual(['', ''])
    const before = row({ state: 'failed', error: 'machine_lost', againAt: '2026-12-31T12:10:00.000Z' })
    expect(cell(before, 'commit')).toBe('9f3ab21 Failed: machine stopped')
    expect(cell(before, 'repository')).toContain('still searched')
    expect(cell(before, 'repository')).toContain('Tried again in 10 minutes.')
  })

  test('each reason, each step and each state has words of its own', () => {
    const short = HOSTED_CODE_ERRORS.map((error) => markOf(row({ ...none, state: 'failed', error }), t)!.text)
    expect(new Set(short).size).toBe(HOSTED_CODE_ERRORS.length)
    expect(new Set(HOSTED_CODE_ERRORS.map((error) => t(ERRORS[error].hint))).size).toBe(HOSTED_CODE_ERRORS.length)
    expect(new Set(HOSTED_CODE_STEPS.map((step) => markOf(row({ ...none, state: 'working', step }), t)!.text)).size).toBe(HOSTED_CODE_STEPS.length)
    expect(new Set(HOSTED_CODE_FILTERS.map((one) => t(FILTERS[one], { number: 1 }))).size).toBe(HOSTED_CODE_FILTERS.length)
    for (const state of HOSTED_CODE_STATES) expect(markOf(row({ state, error: null }), t) === null).toBe(state === 'ready')
    // nothing went wrong with an empty repository, or one that a rule keeps out
    expect(HOSTED_CODE_ERRORS.filter((error) => markOf(row({ ...none, state: 'failed', error }), t)!.tone === 'open')).toEqual(['empty', 'kept_out'])
    expect(markOf(row({ ...none, state: 'waiting', step: 'place' }), t)!.text).toBe('Waiting for a machine')
    expect(markOf(row({ ...none, state: 'failed', error: null }), t)!.text).toBe('Failed')
  })

  test('says that a push is not in it yet, that it holds a part, and that nobody can be asked who calls', () => {
    expect(notesOf(row({ isBehind: true }), NOW, t)).toEqual([])
    expect(notesOf(row({ isBehind: true, state: 'working', step: 'cloning' }), NOW, t)).toEqual(['A newer push is not in it yet.'])
    expect(notesOf(row({ index: { ...INDEX, files: 20_000, filesTotal: 45_000 } }), NOW, t)).toEqual(['Holds 20,000 of 45,000 files: the repository is too large for all of them.'])
    const [failed, off] = [notesOf(row({ index: { ...INDEX, hasGraph: false }, graphError: 'memory' }), NOW, t), notesOf(row({ index: { ...INDEX, hasGraph: false }, graphError: 'not_available' }), NOW, t)]
    expect([failed.length, off.length, failed[0] === off[0]]).toEqual([1, 1, false])
    // it is on its way
    expect(notesOf(row({ state: 'working', step: 'writing', index: { ...INDEX, hasGraph: false } }), NOW, t)).toEqual([])
    // the time has just passed
    expect(notesOf(row({ ...none, state: 'failed', error: 'fetch_failed', againAt: '2026-12-31T11:59:00.000Z' }), NOW, t).at(-1)).toBe('Tried again now.')
  })

  test('with rights: a box with the name of the repository, for all that are shown one in the heading', () => {
    const asked: string[] = []
    const choosing: Choosing = { chosen: new Set([row().repositoryId]), areAll: false, isBusy: false, toggle: (id) => asked.push(id), toggleAll: () => asked.push('all') }
    const html = shown(row(), choosing)
    expect(/<input[^>]*data-code-index-choose="acme\/shop-demo"[^>]*>/.exec(html)![0]).toContain('checked=""')
    expect(html).toContain('aria-label="Choose acme/shop-demo"')
    const head = render(createElement(Fragment, null, codeIndexColumns(NOW, t, choosing)[0]!.header))
    expect(head).toContain('aria-label="Choose all that are shown"')
    expect(shown(row(), { ...choosing, isBusy: true })).toContain('aria-disabled="true"')
  })

  test('a name is a text, never a tag', () => {
    const odd = row({ fullName: 'acme/<img src=x onerror=alert(1)>' })
    expect(shown(odd)).not.toContain('<img')
    expect(cell(odd, 'repository')).toContain('onerror')
  })
})

describe('what the list can be narrowed to', () => {
  const counts = { waiting: 2, working: 1, ready: 5, failed: 0, off: 3, over_limit: 0 }
  test('the states that there are, and the one that is chosen though it is empty now', () => {
    expect(filtersOf(counts, 'wanted')).toEqual(['wanted', 'ready', 'working', 'waiting', 'off'])
    expect(filtersOf(counts, 'failed')).toContain('failed')
    expect([countOf(counts, 'wanted'), countOf(counts, 'off'), totalOf(counts)]).toEqual([8, 3, 11])
    expect(filtersOf({} as never, 'wanted')).toEqual(['wanted'])
  })

  test('read again quickly only while something is built', () => {
    const settings = { scope: 'all', limit: null, supported: true, mayManage: true } as const
    expect(rereadMs({ ...settings, counts })).toBe(5_000)
    expect(rereadMs({ ...settings, counts: { ...counts, waiting: 0, working: 0 } })).toBe(60_000)
    expect(rereadMs(undefined)).toBe(60_000)
  })

  test('only what has an index, or is to get one, can be removed', () => {
    expect(HOSTED_CODE_STATES.filter((state) => isRemovable({ state, index: null }))).toEqual(HOSTED_CODE_STATES.filter((state) => state !== 'off'))
  })
})

describe('asking for several', () => {
  const refusal = (code: string, status: number, details: unknown = null) => new PlatformApiError({ status, code: code as never, message: 'x', requestId: 'req_1', details })

  test('one after the other; one that is gone is passed over', async () => {
    const [log, progress]: [string[], number[]] = [[], []]
    const answer = await askEach(['a', 'b', 'c'], async (id) => {
      log.push(`begin ${id}`)
      await Promise.resolve()
      if (id === 'b') throw refusal('not_found', 404)
      log.push(`end ${id}`)
    }, (done) => progress.push(done))
    expect(log).toEqual(['begin a', 'end a', 'begin b', 'begin c', 'end c'])
    expect(answer).toEqual({ done: ['a', 'c'], error: null })
    expect(progress).toEqual([1, 2, 3])
  })

  test('a full plan stops it, and is said with the number', async () => {
    const full = refusal('quota_exceeded', 402, { limitKey: 'code_index.repositories.max', limit: 10 })
    const asked: string[] = []
    const answer = await askEach(['a', 'b', 'c'], async (id) => { asked.push(id); if (id === 'b') throw full }, () => {})
    expect([asked, answer]).toEqual([['a', 'b'], { done: ['a'], error: full }])
    const problem = codeIndexProblem(full)
    expect(problem.usageLink).toBe(true)
    expect(t(problem.key, problem.values)).toBe('Your plan has room for 10 repositories in the index. Remove one first, or change the plan.')
    expect(codeIndexProblem(refusal('forbidden', 403)).notAllowed).toBe(true)
  })
})
