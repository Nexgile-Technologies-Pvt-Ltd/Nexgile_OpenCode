/** What stands on the page of a pull request, for whom (PRQ-4): text from outside that can do nothing, the sentences with their lines, and what a file says of itself. */
import { describe, expect, test } from 'bun:test'
import type { MySetupHandover, PullRequestExplanation, PullRequestFile } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { ReactNode } from 'react'
import { HandedOrg } from '../../../shell/OrgRoute'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { hunksOf } from '../difference'
import { createDifferences } from '../differences'
import { DifferenceView } from '../DifferenceView'
import { Explanation, isGone, Sentence } from '../Explanation'
import { FileCard } from '../FileCard'
import { Marks } from '../Marks'
import { ChecksPill, ReviewPill, Size, StatePill } from '../parts'
import { authorWord, statusWord, stepWord } from '../words'

setupI18n()
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const words = (page: string) => page.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ')
const t = i18n.t.bind(i18n)

describe('an explanation that is about an older commit (#2296)', () => {
  const said = { text: 'The sum is rounded once.', places: [{ path: 'src/total.ts', side: 'new' as const, from: 42, to: 43 }] }
  const of = (over: Partial<PullRequestExplanation> = {}): PullRequestExplanation => ({
    state: 'none', problem: null, head: 'a'.repeat(40), what: [said], order: [{ name: 'The sum', why: '', paths: ['src/total.ts'] }], risks: [], untested: [], leftOut: 0, model: 'made-up', writtenAt: '2027-01-01T08:00:00.000Z', ...over,
  } as PullRequestExplanation)
  const NEWER = 'b'.repeat(40)
  const org = { orgId: '01890000-0000-7000-8000-000000000001', slug: 'acme', orgName: 'Acme', step: 'git' } as unknown as MySetupHandover
  const shown = (explanation: PullRequestExplanation) => words(html(
    <HandedOrg handover={org}><Explanation read={{ value: explanation, error: null, reading: false, isOther: false, again: () => {}, put: () => {} } as never} head={NEWER} mayExplain={false} busy={false} refused={null} places={{ nameOf: () => 'total.ts', hrefOf: () => '#' }} onWrite={() => {}} /></HandedOrg>))
  test('is gone when a newer one took every line away that it spoke of, and only then', () => {
    expect(isGone(of({ what: [] }), NEWER)).toBe(true)
    expect(isGone(of(), NEWER)).toBe(false)
    // about the commit that is shown, a model may have had nothing to say; it is not asked again and again
    expect(isGone(of({ what: [], state: 'written' }), 'a'.repeat(40))).toBe(false)
    for (const none of [null, of({ what: [], head: null })]) expect(isGone(none, NEWER)).toBe(false)
    expect(isGone(of({ what: [] }), null)).toBe(false)
  })
  test('says that nothing of it is left, and not that its lines are still there', () => {
    expect(shown(of({ what: [] }))).toContain(t('web.pullRequests.explain.gone', { commit: 'aaaaaaa' }))
    expect(shown(of({ what: [] }))).not.toContain(t('web.pullRequests.explain.older', { commit: 'aaaaaaa' }))
    expect(shown(of())).toContain(t('web.pullRequests.explain.older', { commit: 'aaaaaaa' }))
  })
})

describe('the text of a pull request', () => {
  const marks = (text: string) => html(<Marks text={text} />)
  test('has its marks: headings, lists, tasks, code, quotes, tables', () => {
    const page = marks('# Why\n\nIt is **one** _two_ ~~three~~ `four`\nnext line\n\n- [x] the sum\n- [ ] the invoice\n\n3. third\n4. fourth\n\n> said\n> before\n\n| a | b |\n|---|---|\n| 1 | **2** |\n\n```ts\nconst a = "<b>"\n```\n\n---')
    expect(page).toContain('<p role="heading" aria-level="3"')
    expect(page).toContain('<strong class="font-semibold">one</strong> <em>two</em> <del>three</del>')
    expect(page).toMatch(/whitespace-pre-line">It is .*<\/code>\nnext line<\/p>/s)
    expect(words(page)).toContain('☑Done: the sum☐Not done: the invoice')
    expect(page).toContain('<ol start="3"')
    expect(page).toMatch(/<blockquote[^>]*><p[^>]*>said\n before<\/p>/)
    expect(page).toMatch(/<th scope="col"[^>]*>a<\/th>.*<td[^>]*>1<\/td><td[^>]*><strong/s)
    expect(page).toContain('const a = &quot;&lt;b&gt;&quot;')
    expect(page).toContain('<hr')
  })
  test('is never HTML: a script, a picture and a form stand there as they were written, and a comment does not', () => {
    const page = marks('<script>alert(1)</script>\n\n<img src="https://evil.test/x.png" onerror="alert(1)">\n\nhello <b onclick="x()">bold</b> <!-- the template says --> there\n\n<details>\n<summary>More</summary>\n\n</details>\n\n<!-- a comment -->')
    expect(page).not.toMatch(/<(?:script|img|b |details|form|iframe)/)
    expect(words(page)).toContain('<script>alert(1)</script>')
    expect(words(page)).toContain('hello <b onclick="x()">bold</b> there')
    expect(page).not.toMatch(/template says|a comment/)
  })
  test('loads nothing: a picture is a link to press', () => {
    const page = marks('![the chart](https://evil.test/track.png?who=me)')
    expect(page).not.toContain('<img')
    expect(page).toMatch(/<a href="https:\/\/evil\.test\/track\.png\?who=me" target="_blank" rel="noopener noreferrer nofollow"[^>]*>Picture: the chart<\/a>/)
  })
  test('a link leads only to the web, and says where it goes when its words name another place', () => {
    expect(marks('[press](javascript:alert(1)) [file](file:///etc/passwd) [data](data:text/html,x) [here](/o/acme/settings) [mail](mailto:a@shop.test)').match(/<a /g)).toHaveLength(1)
    expect(words(marks('[https://app.nexgile.test/sign-in](https://evil.test/sign-in)'))).toContain('https://app.nexgile.test/sign-in (evil.test)')
    expect(words(marks('[http://localhost:5180/sign-in](https://evil.test/)'))).toContain('(evil.test)')
    expect(words(marks('[https://shop.test:8080/a](https://shop.test:8080/a)'))).not.toContain('(')
    // one link in another one: a browser would take the one inside
    expect(marks('[https://app.nexgile.test/sign-in](https://evil.test/sign-in) [![badge](https://b.test/x.svg)](https://c.test)').match(/<a href="[^"]*"/g)).toEqual(['<a href="https://evil.test/sign-in"', '<a href="https://c.test"'])
    expect(words(marks('[github.com](https://www.github.com/a)'))).not.toContain('(')
    expect(marks('see www.shop.test and https://shop.test/a?b=1&c=2, or [x][1]\n\n[1]: https://evil.test')).toMatch(/href="https:\/\/www\.shop\.test".*href="https:\/\/shop\.test\/a\?b=1&amp;c=2"/s)
  })
  test('shows what no eye sees, and a thousand quotes in each other do not break it', () => {
    expect(words(marks('pay\u202Eyap'))).toContain('pay[U+202E]yap')
    expect(words(marks(`${'>'.repeat(3_000)} deep`))).toContain('deep')
    expect(words(marks(`${'['.repeat(2_000)}x`))).toContain('x')
    expect(words(marks('**a'.repeat(500)))).toContain('a')
  })
})

describe('the lines', () => {
  const view = (difference: string, isSideBySide: boolean, over = {}) => html(<DifferenceView path="src/a.ts" hunks={hunksOf(difference)} isSideBySide={isSideBySide} spot={null} turn={0} under={() => []} {...over} />)
  const SMALL = '@@ -1,2 +1,2 @@ pay\n const a = 1\n-const sum = total(a)\n+const sum = total(b)'
  test('stand side by side or in one column, with what changed in a line marked', () => {
    const two = view(SMALL, true)
    expect(two).toMatch(/<tr data-old="2" data-new="2"[^>]*><td[^>]*data-n="2"[^>]*><\/td><td[^>]*data-side="old" data-sign-of="−">const sum = total\(<span[^>]*>a<\/span>\)<\/td><td[^>]*data-n="2"[^>]*><\/td><td[^>]*data-side="new" data-sign-of="\+">/)
    const one = view(SMALL, false)
    expect(one.match(/<tr data-/g)).toHaveLength(3)
    expect(one).toMatch(/<tr data-old="2" data-kind="old"/)
    expect(words(two)).toContain('Lines 1 to 2 · pay')
  })
  test('show code as text, and a sign that turns the letters around by its name', () => {
    const page = view('@@ -1 +1 @@\n-<img src=x onerror=alert(1)>\n+if (a\u202E) {', true)
    expect(page).not.toMatch(/<img|\u202E/)
    expect(page).toMatch(/data-sign="">U\+202E</)
  })
  test('what belongs to a line stands under it; a line that somebody goes to is marked', () => {
    const page = view(SMALL, true, { spot: { side: 'new', from: 2, to: 2 }, under: (row: { new: { new: number | null } | null }) => (row.new?.new === 2 ? [{ at: { side: 'new', line: 2 }, key: 'f', node: <li>found</li> }] : []), tools: <p>tools</p> })
    expect(page).toMatch(/data-spot="".*<td colSpan="4"[^>]*><ul[^>]*><li>found<\/li><\/ul><p>tools<\/p>/s)
    expect(page.match(/data-spot/g)).toHaveLength(1)
  })
  test('a line of a hundred thousand letters is not drawn whole', () => {
    const page = view(`@@ -0,0 +1 @@\n+${'x'.repeat(100_000)}`, false)
    expect(page.length).toBeLessThan(12_000)
    expect(words(page)).toContain('Show 96,000 more letters')
  })
})

const file = (over: Partial<PullRequestFile> = {}): PullRequestFile => ({ path: 'src/total.ts', previousPath: null, status: 'modified', additions: 12, deletions: 3, without: null, quiet: null, isMoved: false, isPicture: false, digest: 'x', isRead: false, ...over })
const all = createDifferences({ client: { call: (() => new Promise(() => {})) as never }, at: { orgId: 'o', repositoryId: 'r', number: 1 }, head: 'a'.repeat(40) })
const card = (over: Partial<PullRequestFile> = {}, isOpen = true) =>
  html(<FileCard index={0} file={file(over)} all={all} isSideBySide isOpen={isOpen} spot={null} turn={0} beside={[]} url="https://github.com/acme/shop/pull/1" host="GitHub" pictureOf={(n, side) => `/picture/${n}/${side}`} onToggle={() => {}} onRead={() => {}} />)
describe('a file', () => {
  test('says what happened to it, how much, and whether it is read', () => {
    expect(words(card())).toBe('src/total.ts+12 −312 lines added, 3 lines removedMark as readReadReading the lines…')
    expect(card({ isRead: true }, false)).toMatch(/type="checkbox"[^>]* checked=""/)
    expect(words(card({ status: 'renamed', previousPath: 'src/<b>.ts', quiet: 'renamed' }, false))).toContain('Was src/<b>.tsOnly another name')
    expect(words(card({ isMoved: true }))).toContain('Only changed their place')
    expect(words(card({ additions: 2_000 }, false))).toContain('This change is long: 2,003 lines.Show the lines')
    expect(words(card({ additions: 2_000, isRead: true }, false))).not.toContain('This change is long')
  })
  test('without lines says why, with the way to its Git host', () => {
    expect(card({ without: 'too_large' })).toMatch(/too?.*large.*href="https:\/\/github\.com\/acme\/shop\/pull\/1"/s)
    expect(words(card({ without: 'binary' }))).toContain('This file is not text')
  })
  test('a picture stands there as it was and as it is; a new one has no before', () => {
    expect(card({ isPicture: true, without: 'binary' }).match(/src="\/picture\/0\/(?:old|new)"/g)).toEqual(['src="/picture/0/old"', 'src="/picture/0/new"'])
    expect(card({ isPicture: true, without: 'binary', status: 'added' }).match(/src="\/picture\/0\/(?:old|new)"/g)).toEqual(['src="/picture/0/new"'])
    expect(card({ isPicture: true, without: 'binary', status: 'removed' }).match(/src="\/picture\/0\/(?:old|new)"/g)).toEqual(['src="/picture/0/old"'])
  })
})

describe('the words', () => {
  const places = { nameOf: (path: string) => (path === 'src/total.ts' ? 'total.ts' : null), hrefOf: ({ path, lines }: { path: string; lines: { from: number } | null }) => `/x#${path}:${lines?.from}` }
  const said = (text: string, ...paths: string[]): PullRequestExplanation['what'][number] => ({ text, places: paths.map((path) => ({ path, side: 'new', from: 42, to: 43 })) })
  test('a sentence has its lines before its end, and leaves out a file that is not here', () => {
    expect(words(html(<Sentence said={said('It is rounded once.', 'src/total.ts', 'gone.ts')} places={places} />))).toBe('It is rounded once total.ts:42–43.')
    expect(html(<Sentence said={said('<img src=x>', 'src/total.ts')} places={places} />)).not.toContain('<img')
  })
  test('who opened it', () => {
    const by = (over: object) => authorWord(t, { name: 'octo', isProgram: false, isMe: false, agent: null, ...over })
    expect([by({}), by({ isMe: true }), by({ name: null }), by({ agent: { forName: 'Eddie Editor', threadId: null } }), by({ agent: { forName: null, threadId: null } })]).toEqual(['by octo', 'by you', 'by somebody whose account is gone', 'by an agent for Eddie Editor', 'by an agent'])
  })
  test('the pills have words, not only a colour', () => {
    const pill = (node: ReactNode) => words(html(node))
    expect([pill(<ChecksPill checks="passing" />), pill(<ChecksPill checks="failing" />), pill(<ChecksPill checks="pending" />), pill(<ChecksPill checks="none" />)]).toEqual(['Checks green', 'Checks failed', 'Checks running', ''])
    expect([pill(<ReviewPill review="review_required" missing={1} />), pill(<ReviewPill review="review_required" missing={2} />), pill(<ReviewPill review="review_required" />), pill(<ReviewPill review="approved" missing={0} />), pill(<ReviewPill review="changes_requested" missing={1} />), pill(<ReviewPill review="none" />)]).toEqual(['Needs 1 approval', 'Needs 2 approvals', 'Needs a review', 'Approved', 'Changes asked for', ''])
    expect(pill(<StatePill state="merged" />)).toBe('Merged')
    expect(pill(<Size additions={null} deletions={null} />)).toBe('')
  })
  test('a step that no model named says what is in it, and a file what happened to it', () => {
    const step = (kind: Parameters<typeof stepWord>[1]['kind'], over = {}) => stepWord(t, { id: 'x', name: null, why: '', kind, folder: null, files: [], ...over })
    expect([step('data'), step('code', { folder: 'packages/shared/src' }), step('code'), step('quiet'), step('code', { name: 'The sum' })]).toEqual(['How data is kept', 'Code in src', 'Code', 'Needs no reading', 'The sum'])
    expect([statusWord(t, file()), statusWord(t, file({ status: 'added' })), statusWord(t, file({ status: 'removed' }))]).toEqual([null, 'New file', 'Deleted'])
  })
})
