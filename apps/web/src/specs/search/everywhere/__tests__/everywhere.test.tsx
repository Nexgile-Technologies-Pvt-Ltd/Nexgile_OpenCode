/** EAS-5: the search with a tab for each kind, and the quick field, rendered with `react-dom/server`. */
import { describe, expect, test } from 'bun:test'
import type { SearchCodePage } from '@nexgile/platform-client'
import { en, render, textOf } from '../../../__tests__/fixtures'
import type { CurrentOrg } from '../../../../shell/OrgRoute'
import { marked } from '../../__tests__/fixtures'
import { SearchBoxView } from '../../SearchBox'
import { IDLE_SEARCH } from '../../useSpecsSearch'
import { CodeResults } from '../CodeResults'
import { EverywhereView, type EverywhereViewProps } from '../EverywherePage'
import type { SearchAddress } from '../model'
import type { CodeState, EverywhereState } from '../useEverywhere'
import { answered, inFile, message, named, PROJECT_ID, requirement } from './fixtures'

const noop = () => {}
const org = { orgId: '00000000-0000-4000-8000-000000000001', slug: 'acme-dev', name: 'Acme', role: 'owner', personal: false } as CurrentOrg
const project = { id: PROJECT_ID, key: 'NEX', name: 'Nexus', myRole: 'owner' as const }
const NO_CODE: CodeState = { status: 'idle', page: null, problem: null, waking: false }
const client = { call: () => new Promise(noop), events: () => ({ close: noop }) } as unknown as EverywhereViewProps['client']

function page(address: Partial<SearchAddress>, state: EverywhereState, over: Partial<EverywhereViewProps> = {}): string {
  const full: SearchAddress = { words: 'lockout', project: null, tab: 'all', since: null, ...address }
  return render(
    <EverywhereView org={org} words={full.words} address={full} state={{ ...state, more: noop, retry: noop }} code={{ ...NO_CODE, retry: noop, wake: noop }} projects={[project]} place={null}
      on={{ tests: true, openPoints: true, code: true }} hasPanel client={client} onWords={noop} onChange={noop} onOpen={noop} {...over} />,
  )
}
/** The attributes of the element with `mark`. */
const tagWith = (html: string, mark: string): string => html.match(new RegExp(`<[a-z]+[^>]*${mark}[^>]*>`))?.[0] ?? ''

describe('the page', () => {
  const items = [requirement(), inFile(), message(), named()]

  test('a tab for each kind with its count, which is read out; the open one is the stop of the Tab key', () => {
    const html = page({}, answered(items))
    expect([...html.matchAll(/data-search-tab="([a-z]+)"/g)].map((m) => m[1])).toEqual(['all', 'requirements', 'designs', 'knowledge', 'feedback', 'work', 'tests', 'comments', 'code', 'skills'])
    expect(tagWith(html, 'data-search-tab="all"')).toMatch(/aria-selected="true".*tabindex="0"/i)
    expect(tagWith(html, 'data-search-tab="knowledge"')).toMatch(/aria-selected="false".*tabindex="-1"/i)
    // Firefox makes a box that scrolls a stop of its own
    expect(tagWith(html, 'data-search-tabs')).toMatch(/tabindex="-1"/i)
    expect(textOf(html)).toContain('Knowledge 1 1 result')
    expect(textOf(html)).toContain('Designs 0 0 results')
  })

  test('before the first numbers each tab keeps the room of one, so that none moves away under the pointer; not without a question, and not for code', () => {
    const rooms = (html: string) => html.split('data-search-tab-room').length - 1
    const nothing: EverywhereState = { ...answered([]), page: null, items: [] }
    const waiting = page({}, { ...nothing, status: 'loading' })
    expect(rooms(waiting)).toBe(9)
    expect(waiting.slice(waiting.indexOf('data-search-tab="code"'), waiting.indexOf('data-search-tab="skills"'))).not.toContain('data-search-tab-room')
    // the first picture, before the page began to ask
    expect(rooms(page({}, { ...nothing, status: 'idle' }))).toBe(9)
    expect(rooms(page({ words: '' }, { ...nothing, status: 'idle' }))).toBe(0)
    expect(rooms(page({}, { ...nothing, status: 'error' }))).toBe(0)
    expect(rooms(page({}, answered(items)))).toBe(0)
  })

  test('a place that this person has not got has no tab', () => {
    const state = answered(items)
    const html = page({}, { ...state, page: { ...state.page!, tabs: state.page!.tabs.filter(({ tab }) => tab !== 'tests' && tab !== 'knowledge') } }, { on: { tests: false, openPoints: true, code: false } })
    for (const tab of ['tests', 'knowledge', 'code']) expect(html).not.toContain(`data-search-tab="${tab}"`)
    expect(html).not.toContain('in:tests')
  })

  test('each line: what it is, its kind, where the words are and how old, and the words marked', () => {
    const text = textOf(page({}, answered(items)))
    for (const said of ['Sign in: Requirements, 2.1 Requirements NEX', 'handbook.pdf Knowledge NEX', 'Page 6 › Sign in, changed Dec 4, 2026', 'FB-7 Locked out for a day Feedback NEX', 'Your application, Aug 4, 2026', 'Winter release Release NEX', en('specs.search.all.byName')]) expect(text).toContain(said)
    expect(page({}, answered(items))).toMatch(/<mark[^>]*>lockout<\/mark>/)
    // in one project its key says nothing
    expect(page({ project: 'NEX' }, answered(items))).not.toContain('data-project-key')
  })

  test('beside the list stands the first result, whole, with what can be done with it', () => {
    const html = page({}, answered([inFile({ replacedBy: { id: '00000000-0000-4000-8000-0000000000f9', name: 'handbook 2026.pdf' } }, { past: true, passages: 5 })]))
    const beside = textOf(html.slice(html.indexOf('data-search-beside')))
    for (const said of [en('specs.search.beside.title', { title: 'handbook.pdf' }), en('specs.search.beside.inFile'), 'handbook 2026.pdf', 'Before it.', 'After it.', 'Security › Page 6 › Sign in', '5 passages of this file', en('specs.search.beside.copy')]) expect(beside).toContain(said)
    expect(textOf(html.slice(0, html.indexOf('data-search-beside')))).toContain(en('specs.search.all.pastReplaced'))
  })

  test('the backslashes of Markdown are not shown; those of a file and of a message are their own', () => {
    const words = marked(String.raw`C:\(old) [[lockout]]`)
    const [spec, file, sent] = [requirement({ hit: { ...requirement().hit, snippet: words }, around: words }), inFile({}, { snippet: words, around: words }), message({ snippet: words })]
    for (const [item, shown] of [[spec, 'C:(old) lockout'], [file, String.raw`C:\(old) lockout`], [sent, String.raw`C:\(old) lockout`]] as const) {
      const html = page({}, answered([item]))
      const at = html.indexOf('data-search-beside')
      for (const part of [html.slice(0, at), html.slice(at)]) expect(textOf(part)).toContain(shown)
    }
  })

  test('on a narrow screen there is no panel, and every result is a stop of the Tab key', () => {
    const narrow = page({}, answered(items), { hasPanel: false })
    expect(narrow).not.toContain('data-search-beside')
    expect(narrow.match(/data-search-result-link/g)).toHaveLength(4)
    expect(narrow).not.toMatch(/<a[^>]*tabindex="-1"[^>]*data-search-result-link/i)
    const wide = page({}, answered(items))
    expect(wide.match(/<a[^>]*tabindex="-1"[^>]*data-search-result-link/gi)).toHaveLength(3)
  })

  test('a kind that did not answer is named, with a way to try again, and has no count', () => {
    const html = page({}, answered([requirement()], {}, { missing: ['knowledge'] }))
    expect(textOf(html)).toContain(en('specs.search.all.missingOne', { kinds: 'Knowledge' }))
    expect(html).toContain('data-search-missing-retry')
    expect(textOf(html)).not.toContain('Knowledge 0')
    expect(textOf(page({}, answered([requirement()], {}, { missing: ['knowledge', 'feedback'] })))).toContain('Knowledge and Feedback did not answer')
    // the tab of another kind says nothing of it
    expect(page({ tab: 'requirements' }, answered([requirement()], { tab: 'requirements' }, { missing: ['knowledge'] }))).not.toContain('data-search-missing')
  })

  test('nothing found: other words, another kind, all projects, any time', () => {
    const html = page({ project: 'NEX', since: 7, tab: 'designs' }, answered([], { tab: 'designs' }, { total: 12 }))
    const text = textOf(html)
    expect(text).toContain(en('specs.search.all.noneHere', { kind: 'Designs', query: 'lockout' }))
    expect([...html.matchAll(/data-search-widen="([a-z]+)"/g)].map((m) => m[1])).toEqual(['tab', 'project', 'since'])
    expect(textOf(page({ words: 'lokcout' }, answered([], {}, { instead: 'lockout' })))).toContain(en('specs.search.instead', { query: 'lockout' }))
    // the project is chosen beside the field, and is not among the words that are offered
    expect(textOf(page({ words: 'lokcout', project: 'NEX' }, answered([], {}, { instead: 'project:NEX lockout' })))).toContain(en('specs.search.instead', { query: 'lockout' }))
    expect(textOf(page({ words: 'kind:design' }, answered([])))).toContain(en('specs.search.onlyFilters'))
    expect(textOf(page({ words: '' }, { ...answered([]), status: 'idle', page: null }))).toContain(en('specs.search.all.empty'))
  })

  test('words that are not all there, more pages, and that All has the best alone', () => {
    expect(textOf(page({}, answered([requirement()], {}, { partly: true })))).toContain(en('specs.search.partly', { count: 1 }))
    expect(page({ tab: 'knowledge' }, answered([inFile()], { tab: 'knowledge', nextCursor: 'next' }))).toContain('data-search-more')
    expect(textOf(page({}, answered(items, {}, { total: 41 })))).toContain(en('specs.search.all.bestOfEach'))
  })

  test('HTML in a name and in a passage is text', () => {
    const html = page({}, answered([message({ title: '<b>Bold</b>', snippet: marked('<script>[[lockout]]</script>'), around: marked('<img src=x> [[lockout]]') })]))
    expect(html).toContain('&lt;b&gt;Bold&lt;/b&gt;')
    expect(html).not.toMatch(/<b>|<script>|<img /)
  })
})

describe('the code of a project', () => {
  const found = (over: Partial<SearchCodePage>): SearchCodePage => ({ state: 'searched', items: [], notSearched: [], ...over })
  const code = (state: Partial<CodeState>, over: { project?: null; mayWake?: boolean; words?: string } = {}) =>
    render(<CodeResults orgSlug="acme-dev" project={over.project === null ? null : project} words={over.words ?? 'lockout'} mayWake={over.mayWake ?? true} state={{ ...NO_CODE, status: 'done', retry: noop, wake: noop, ...state }} />)

  test('says why there is nothing: no project, no word, no repository, asleep, no answer', () => {
    expect(textOf(code({}, { project: null }))).toContain(en('specs.search.code.chooseProject'))
    expect(textOf(code({}, { words: '' }))).toContain(en('specs.search.code.noWords'))
    expect(textOf(code({ page: found({ state: 'no_repository' }) }))).toContain(en('specs.search.code.connect'))
    expect(code({ page: found({ state: 'asleep' }) })).toContain('data-search-code-wake')
    const reader = code({ page: found({ state: 'asleep' }) }, { mayWake: false })
    expect(reader).not.toContain('data-search-code-wake')
    expect(textOf(reader)).toContain(en('specs.search.code.askInstead'))
    expect(code({ page: found({ state: 'no_answer' }) })).toContain('data-search-code-retry')
    expect(textOf(code({ page: found({ state: 'asleep' }), waking: true }))).toContain(en('specs.search.code.waking', { project: 'Nexus' }))
  })

  test('some are only in the machine: they are named under what was found, with the way to start it', () => {
    const items = [{ repository: 'acme/app', path: 'src/lock.ts', startLine: 1, endLine: 2, line: 1, symbols: [], text: 'lockout', marks: [], commit: 'abc', url: null }] as SearchCodePage['items']
    const page = (state: 'asleep' | 'no_answer', repositories = ['acme/old'], count = 1) => ({ page: found({ items, machine: { state, repositories, count } }) })
    const asleep = code(page('asleep'))
    expect([asleep.includes('data-search-code-hit'), asleep.includes('data-search-code-wake'), textOf(asleep).includes(en('specs.search.code.machineAsleep', { count: 1, repositories: 'acme/old' }))]).toEqual([true, true, true])
    expect(code(page('asleep'), { mayWake: false })).not.toContain('data-search-code-wake')
    expect(textOf(code(page('asleep', ['acme/a', 'acme/b'], 9)))).toContain('acme/a and acme/b and 7 more were not searched')
    expect(code(page('no_answer'))).toContain('data-search-code-retry')
    const waking = code({ ...page('asleep'), waking: true })
    expect([waking.includes('data-search-code-hit'), waking.includes('data-search-code-wake'), textOf(waking).includes(en('specs.search.code.waking', { project: 'Nexus' }))]).toEqual([true, false, true])
  })

  test('the lines as they are written, where they are, and the repositories that were left out', () => {
    const html = code({ page: found({
      items: [{ repository: 'acme/app', path: 'src/lock.ts', startLine: 10, endLine: 14, line: 12, symbols: ['lock'], text: 'const lockout = `${a ** b}`', marks: [[6, 13]], commit: 'abc', url: 'https://git.example/acme/app/blob/abc/src/lock.ts#L12' }],
      notSearched: [{ repository: 'acme/old', why: 'reading' }, { repository: 'acme/secret', why: 'not_readable' }],
    }) })
    const text = textOf(html)
    for (const said of ['src/lock.ts:12', 'acme/app', 'lockout = `${a ** b}`', 'acme/old is being read', 'acme/secret was not searched', '1 place in the code']) expect(text).toContain(said)
    expect(tagWith(html, 'href="https://git.example')).toContain('rel="noopener noreferrer"')
  })
})

test('the quick field shows the first of three kinds and leads to the page', () => {
  const html = render(
    <SearchBoxView value="lockout" open active={1} mac={false} state={{ ...IDLE_SEARCH, query: 'lockout', status: 'done', found: [requirement(), inFile(), message()] }}
      onChange={noop} onKeyDown={noop} onFocus={noop} onBlur={noop} onOpen={noop} onOpenNamed={noop} onOpenFound={noop} onSeeAll={noop} onActive={noop} />,
  )
  expect([...html.matchAll(/data-search-option="([a-z]+)"/g)].map((m) => m[1])).toEqual(['requirements', 'knowledge', 'feedback'])
  expect(html).toContain('data-search-see-all')
  expect(textOf(html)).toContain('Knowledge NEX handbook.pdf')
})
