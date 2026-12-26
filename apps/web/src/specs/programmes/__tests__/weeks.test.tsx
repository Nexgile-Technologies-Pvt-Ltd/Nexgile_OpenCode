/** SGN-4.2 in the web app, the weekly state: how its text is drawn, where its links lead, and what is said of the page. */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type ProgrammeWeek } from '@nexgile/platform-client'
import { noNumbers, weekText } from '@nexgile/spec-model/programme-week'
import { en, render, textOf } from '../../__tests__/fixtures'
import { unprovenIn } from '../model'
import { WeekEditor, WeekView } from '../ProgrammeWeekPage'
import { WeekList } from '../ProgrammeWeeksPage'
import { WeekText } from '../WeekText'
import { innerHref, weekBlocks } from '../week-markdown'

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const AT = '2026-12-23T09:00:00.000Z'
const BASE = `/o/acme/specs/TAX/programme/weeks/${id(5)}`
const none = () => {}
const draw = (markdown: string) => render(<WeekText markdown={markdown} base={BASE} />)
const links = (html: string) => [...html.matchAll(/<a href="([^"]+)"/g)].map(m => m[1])

describe('the text', () => {
  test("an item's box is drawn, not shown as signs", () => {
    const html = draw('- [x] the interface is **agreed**\n- [ ] the first run')
    expect([...html.matchAll(/<input[^>]*>/g)].map(([input]) => /checked/.test(input))).toEqual([true, false])
    expect(html).toMatch(/<label><input[^>]*\/>the interface is <strong>agreed<\/strong><\/label>/)
    expect(textOf(html)).not.toMatch(/\[[ x]\]/)
  })

  test('what the server writes: a name is never markup, and the links of the page stay in the app', () => {
    const name = 'Pay_roll* [x](https://evil.test) \\ <b>|'
    const text = weekText({
      now: { projects: [{ id: id(11), name, numbers: { ...noNumbers(), openPoints: 3 } }], silent: 2, releases: [{ id: id(21), name: 'June (final)', date: '2027-06-30', ready: 1, projects: 3 }] },
      before: null,
      projectHref: p => `../../programme#project-${p}`,
      releaseHref: r => `../releases/${r}`,
    })
    const html = draw(text)
    expect(links(html)).toEqual([`/o/acme/specs/TAX/programme#project-${id(11)}`, `/o/acme/specs/TAX/programme/releases/${id(21)}`])
    expect(textOf(html)).toContain(name)
    expect(textOf(html)).toContain('June (final)')
    expect(textOf(html)).toContain('3 open points')
    expect(html.match(/role="heading" aria-level="3"/g)).toHaveLength(3)
  })

  test("a link of the page in code, in a table and in a list", () => {
    const html = draw('`[a](../releases/1)`\n\n| Release |\n| --- |\n| [June](../releases/2) |\n\n- [July](./releases/3) and [a file](src/a.ts)')
    expect(textOf(html)).toContain('[a](../releases/1)')
    expect(links(html)).toEqual(['/o/acme/specs/TAX/programme/releases/2', '/o/acme/specs/TAX/programme/weeks/releases/3'])
    expect(textOf(html)).toContain('a file (src/a.ts)')
  })

  test('a link that leaves the app says where it leads and opens apart; one that is not safe is its words', () => {
    expect(links(draw('见 https://plan.test/c（第二版），和“https://plan.test/d”。'))).toEqual(['https://plan.test/c', 'https://plan.test/d'])
    const html = draw('See [the plan](https://plan.test/a) and https://plan.test/b. Not [this](javascript:alert(1)) or [that](//evil.test/x).')
    expect(links(html)).toEqual(['https://plan.test/a', 'https://plan.test/b'])
    expect(html.match(/target="_blank" rel="noopener noreferrer nofollow"/g)).toHaveLength(2)
    expect(textOf(html)).toContain('(https://plan.test/a)')
    expect(textOf(html)).toContain('this')
  })

  test('lists, bold, code and a table; no picture and no HTML', () => {
    const html = draw(['1. **3** done', '   - 2 *late*', '', '| Project | Open |', '|---|---:|', '| `a\\_b` | 4 |', '| short |', '', '![a chart](https://evil.test/x.png) <script>1</script>'].join('\n'))
    expect(html).toContain('<strong>3</strong>')
    expect(html).toContain('<em>late</em>')
    expect(html).toContain('>a\\_b</code>')
    expect(html.match(/<td /g)).toHaveLength(4)
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<script')
    expect(textOf(html)).toContain('a chart')
  })

  test('a line with a bar is no table, nor is one in a code block', () => {
    expect(weekBlocks('3 | 4 of them').map(b => b.type)).toEqual(['paragraph'])
    expect(weekBlocks('```\na | b\n--|--\n1 | 2\n```').map(b => b.type)).toEqual(['code'])
  })

  test('an address of the app is read from the page; another place is not', () => {
    expect(innerHref('../../items/TAX-1?x=1#c', BASE)).toBe('/o/acme/specs/TAX/items/TAX-1?x=1#c')
    expect(innerHref('/o/acme/specs', BASE)).toBe('/o/acme/specs')
    for (const outside of ['https://x.test/', '//x.test/y', 'mailto:a@x.test', 'https://app.invalid/x']) expect(innerHref(outside, BASE)).toBeNull()
  })
})

describe('the page', () => {
  const week = (over: Partial<ProgrammeWeek> = {}): ProgrammeWeek => ({ id: id(5), day: '2026-12-23', writtenBy: 'numbers', sentAt: null, sentByName: null, version: 1, since: null, markdown: '3 points are open.', unknownNumbers: [], mayManage: true, ...over })

  test('it says who wrote it and since when it counts changes', () => {
    expect(textOf(render(<WeekView week={week()} path={BASE} />))).toContain(`${en('specs.programmes.weeks.writtenBy.numbers')} ${en('specs.programmes.weeks.first')}`)
    const next = textOf(render(<WeekView week={week({ writtenBy: 'agent', since: '2026-12-16' })} path={BASE} />))
    expect(next).toContain(en('specs.programmes.weeks.writtenBy.agent'))
    expect(next).toContain('16')
  })

  test('numbers that nobody counted are pointed out before it is sent, not afterwards', () => {
    const waiting = render(<WeekView week={week({ writtenBy: 'person', unknownNumbers: ['47', '12%'] })} path={BASE} />)
    expect(waiting).toContain('data-week-unknown-numbers="2"')
    expect(textOf(waiting)).toContain('47, 12%')
    expect(render(<WeekView week={week({ sentAt: AT, unknownNumbers: ['47'] })} path={BASE} />)).not.toContain('data-week-unknown-numbers')
  })

  test('a refused text names the sentences that have nothing behind them', () => {
    const error = new PlatformApiError({ code: 'week_sentence_unproven', message: 'x', requestId: 'r', status: 422, details: { sentences: ['All is well.', 4] } } as never)
    expect(unprovenIn(error)).toEqual(['All is well.'])
    const html = render(<WeekEditor markdown="All is well." busy={false} refusal={{ key: 'specs.programmes.errors.weekUnproven', sentences: unprovenIn(error) }} onSave={none} onCancel={none} />)
    expect(textOf(html)).toContain(en('specs.programmes.errors.weekUnproven'))
    expect(html).toContain('<li>All is well.</li>')
    expect(html).toContain('aria-invalid="true"')
    expect(html).not.toContain('data-week-now')
  })

  test('the editor of somebody who was overtaken shows the page of the other person above their text', () => {
    const html = render(<WeekEditor markdown="mine 1" now={<WeekText markdown="theirs 2" base={BASE} />} busy={false} refusal={null} onSave={none} onCancel={none} />)
    expect(textOf(html)).toContain(en('specs.programmes.weeks.changedMeanwhile'))
    expect(html.indexOf('theirs 2')).toBeLessThan(html.indexOf('mine 1'))
    expect(html.indexOf('theirs 2')).toBeGreaterThan(html.indexOf('data-week-now'))
  })

  test('the list: the one that waits says so, one that was sent by whom; only who runs the programme writes one', () => {
    const list = (mayManage: boolean, weeks = [week(), week({ id: id(6), day: '2026-12-16', sentAt: AT, sentByName: 'Kim' })]) => render(<WeekList weeks={weeks} mayManage={mayManage} orgSlug="acme" projectKey="TAX" busy={false} onWrite={none} />)
    const html = list(false)
    expect(links(html)[0]).toBe(BASE)
    expect(textOf(html)).toContain(en('specs.programmes.weeks.waiting'))
    expect(textOf(html)).toMatch(/Sent .* by Kim/)
    expect(html).not.toContain('data-programme-week-write')
    expect(list(true)).toContain('data-programme-week-write')
    expect(textOf(list(false, []))).toBe(en('specs.programmes.weeks.empty'))
  })
})
