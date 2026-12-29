/** OLD-7: what the step Publish draws. Presses, requests and the files themselves are in `specs-old-system-files.e2e.ts`. */
import { describe, expect, test } from 'bun:test'
import type { OldSystemFilesView, OldSystemPublication } from '@nexgile/platform-client'
import { formatDate } from '../../../format'
import { ORG_ID, PROJECT_ID, render, textOf } from '../../__tests__/fixtures'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { CheckResult } from '../CheckFile'
import { ChangedRules, PublicationItem, Publications } from '../Publications'
import { publishProblem } from '../model'
import { Holds, Now, PublishForm } from '../PublishForm'
import { OtherFile } from '../PublishStep'
import { AT, CLAIMS, file, holds, OLIVIA, PREMIUMS, publication, SYSTEM, uid, view } from './world'

const nothing = () => {}
const RAW_KEY = /specs\.[a-z]+[A-Z]?[\w.]*\.[\w.]+|\{\{|undefined|NaN/
const client = { call: () => new Promise(() => {}) } as unknown as SpecsClient
const params = { orgId: ORG_ID, projectId: PROJECT_ID }
const marked = (html: string, name: string) => [...html.matchAll(new RegExp(`${name}="([^"]*)"`, 'g'))].map((m) => m[1])
const day = formatDate(AT)
/** The inputs that are on, by what they are. */
const on = (html: string) => (html.match(/<input[^>]*>/g) ?? []).filter((i) => i.includes(' checked=""')).map((i) => /data-choice="([^"]*)"/.exec(i)?.[1] ?? /data-publish-form="([^"]*)"/.exec(i)?.[1] ?? /role="([^"]*)"/.exec(i)?.[1])

describe('the form', () => {
  const form = (over: Partial<OldSystemFilesView> = {}) => render(<PublishForm {...{ client, params, seq: 0, systemId: SYSTEM }} checkHref="/check" view={view(over)} onNames={nothing} onPublished={nothing} onStale={nothing} />)
  test('begins with all rules of all areas in all four forms, and says what each choice means', () => {
    const html = form()
    expect(on(html)).toEqual(['publish-rules:all', 'publish-areas:all', 'pages', 'excel', 'pdf', 'json'])
    const text = textOf(html)
    expect(text).toContain('Which rules All rules With how sure each one is. Only confirmed ones Rules that a person confirmed. Only what differs')
    expect(text).toContain('All 2 areas Only some areas')
    expect(text).toContain('The files are made in the background. You get a message when they are ready.')
    expect(text).not.toMatch(RAW_KEY)
    // the list of areas is there once somebody wants only some
    expect(marked(html, 'data-publish-area')).toEqual([])
  })
  test('does not ask about areas where there is one or none', () => {
    expect(form({ areas: [CLAIMS] })).not.toContain('publish-areas')
    expect(form({ areas: [] })).not.toContain('publish-areas')
  })
  test('who manages the project says whether files name people; everybody else reads it', () => {
    expect(form()).not.toContain('role="switch"')
    expect(textOf(form())).toContain('Files do not name people: they say “Expert 1” instead.')
    expect(textOf(form({ names: true }))).toContain('Files name the people who confirmed, graded and decided.')
    expect(form({ mayName: true })).toMatch(/role="switch"/)
    expect(on(form({ mayName: true }))).not.toContain('switch')
    expect(on(form({ mayName: true, names: true }))).toContain('switch')
  })
})

test('the step names the other file, that of whole pages, and makes it (QAL-2)', () => {
  const html = render(<OtherFile org={{ orgId: ORG_ID }} project={{ id: PROJECT_ID, key: 'PA' }} />)
  expect(textOf(html)).toBe('These files have the rules, each with its proof. Whole pages with all of their text are another file: Download')
  expect(html).toMatch(/<button[^>]*aria-describedby="[^"]+"[^>]*data-part-download=""/)
})

describe('what the files will hold', () => {
  const says = (over: Parameters<typeof holds>[0] = {}, isOld = false) => textOf(render(<Holds holds={holds(over)} isOld={isOld} checkHref="/check" />))
  test('in sentences', () => {
    expect(says()).toBe('8,420 rules in 610 areas 148 of 8,420 are confirmed. 266 differences from the handbook. By the sample of the experts, 94% of the rules are right, between 90% and 97%. 3 passages of the handbook are left out, because you may not open their files.')
  })
  test('one is one, and what there is not is not said', () => {
    expect(says({ rules: 1, areas: 1, confirmed: 0, differences: 1, hidden: 1, figure: null })).toBe('1 rule in 1 area 0 of 1 are confirmed. 1 difference from the handbook. 1 passage of the handbook is left out, because you may not open its file.')
    expect(says({ differences: 0, hidden: 0, figure: null })).toBe('8,420 rules in 610 areas 148 of 8,420 are confirmed.')
    expect(says({ rules: 0, confirmed: 0 })).toBe('There is no rule of this choice yet.')
  })
  test('says of the rules whose words the check found wrong that the files hold the old ones, with the way to the new', () => {
    const quiet = { differences: 0, hidden: 0, figure: null }
    expect(says({ ...quiet, toAccept: 1 })).toEndWith('For 1 of these rules the check against the code found new words, which nobody accepted yet. Published now, the files hold the old words and say that. Go to the new words')
    expect(says({ ...quiet, toAccept: 1_200 })).toContain('For 1,200 of these rules')
    expect(render(<Holds holds={holds({ toAccept: 2 })} isOld={false} checkHref="/o/acme/old-system?step=check" />)).toMatch(/data-publish-words="2".*href="\/o\/acme\/old-system\?step=check"/)
    expect(render(<Holds holds={holds()} isOld={false} checkHref="/check" />)).not.toContain('data-publish-words')
  })
  test('that nobody could count: with too many rules, trying again would not help', () => {
    const now = (code: string, status: number) => {
      const problem = publishProblem({ status, code, message: '' })
      return render(<Now id="now" idle={false} checkHref="/check" counted={{ holds: null, isOld: false, problem, again: nothing }} />)
    }
    expect(textOf(now('limit_reached', 422))).toBe('What the files will hold At most 30,000 rules can be published at once. Choose areas.')
    expect(textOf(now('unavailable', 503))).toEndWith(' Retry')
  })
  test('of a choice before are dimmed', () => {
    expect(render(<Holds holds={holds()} isOld checkHref="/check" />)).toMatch(/opacity-60[^>]*aria-busy="true"/)
    expect(render(<Holds holds={holds()} isOld={false} checkHref="/check" />)).not.toContain('aria-busy')
  })
})

const item = (over: Partial<OldSystemPublication> = {}, userId: string | null = null) => render(<PublicationItem {...{ client, params, userId }} systemId={SYSTEM} one={publication(over)} featureHref={(name) => `/f/${name}`} />)
describe('one publishing', () => {
  test('says what, who, when, its numbers, what is new, and gives its files', () => {
    const html = item()
    expect(textOf(html)).toBe(`Number 3: All rules ${day}, by Olivia Owner 8,420 rules · 148 confirmed · 266 differences from the handbook 3 passages of the handbook were left out: whoever published this may not open their files. Since ${day}: 14 new and 3 with other words. Show them Reading what is different Pages, 1.2 MB Excel, 1.2 MB PDF, 1.2 MB JSON, 1.2 MB The files stay until ${day}. Check number: ab12-cd34-ef56`)
    expect(marked(html, 'data-publish-file')).toEqual(['pages', 'excel', 'pdf', 'json'])
    expect(html).toContain('download="policy-administration-3.xlsx"')
    expect(html).toMatch(/hidden=""[^>]*>/)
    expect(textOf(html)).not.toMatch(RAW_KEY)
  })
  test('of some areas names them, and counts those that it does not name', () => {
    const areas = (names: string[], count = names.length) => textOf(item({ rules: 'confirmed', areas: { count, names } }))
    expect(areas(['Claims', 'Premiums'])).toStartWith('Number 3: Only confirmed ones, Claims and Premiums')
    expect(areas(['A', 'B', 'C'], 4)).toStartWith('Number 3: Only confirmed ones, A, B, C and 1 more area')
    expect(areas(['A', 'B', 'C'], 1_003)).toStartWith('Number 3: Only confirmed ones, A, B, C and 1,000 more areas')
    // those that are deleted have no name any more
    expect(areas([], 2)).toStartWith('Number 3: Only confirmed ones, 2 areas')
  })
  test('the first one has nothing before it, and one without changes says so', () => {
    expect(item({ changes: null })).not.toContain('data-publish-since')
    const same = item({ changes: { since: AT, new: 0, words: 0, state: 0, gone: 0 } })
    expect(textOf(same)).toContain(`Nothing is different since ${day}.`)
    expect(same).not.toContain('<button')
  })
  test('that is being made tells who asked that a message comes', () => {
    for (const state of ['waiting', 'working'] as const) {
      const making = { state, holds: null, changes: null, files: [], check: null }
      expect(textOf(item(making, OLIVIA.id))).toEndWith('The files are being made. You can leave this page: you get a message when they are ready.')
      expect(textOf(item(making, uid(77)))).toEndWith('The files are being made.')
      expect(item(making)).not.toContain('data-publish-gone')
    }
  })
  test('that failed says why, and leads to the rule with the password', () => {
    const failed = (failure: OldSystemPublication['failure'], failedRule: OldSystemPublication['failedRule'] = null) => item({ state: 'failed', failure, failedRule, holds: null, changes: null, files: [], check: null })
    for (const failure of ['empty', 'gone', 'secret', 'too_large', 'no_font', 'failed'] as const) {
      expect(textOf(failed(failure))).not.toMatch(RAW_KEY)
      expect(marked(failed(failure), 'data-publish-failed')).toEqual([failure])
    }
    const html = failed('secret', { id: uid(5), ref: 'REQ-POL-012', feature: 'night-run' })
    expect(textOf(html)).toEndWith('then publish again. Open REQ-POL-012')
    expect(html).toContain('href="/f/night-run"')
    expect(textOf(failed('secret', { id: uid(5), ref: null, feature: 'night-run' }))).toEndWith('Open the rule')
  })
  test('whose files are gone, or are not for the reader, has no way to them', () => {
    const gone = item({ files: [] })
    expect(textOf(gone)).toEndWith('The files are gone after 30 days. Publish again to get them.')
    const closed = item({ mayDownload: false })
    expect(textOf(closed)).toEndWith('These files hold something that you may not open. Publish your own.')
    for (const html of [gone, closed]) expect(html).not.toContain('/files/')
  })
  test('by somebody who is gone has the day alone', () => {
    expect(textOf(item({ by: null }))).toStartWith(`Number 3: All rules ${day} 8,420 rules`)
  })
})

test('nothing published yet says so', () => {
  expect(textOf(render(<Publications {...{ client, params }} systemId={SYSTEM} publications={[]} userId={null} featureHref={String} />))).toBe('Published Nothing was published yet.')
})

test('QAL-2: what is different names the publication it is compared with, for two of one day have the same date; one that is not in the list any more has its date', () => {
  const none = { new: 0, words: 0, state: 0, gone: 0 }
  const five = publication({ id: uid(505), number: 5, createdAt: AT, changes: null })
  const list = (publications: OldSystemPublication[]) => textOf(render(<Publications {...{ client, params }} systemId={SYSTEM} publications={publications} userId={null} featureHref={String} />))
  const six = (since: string, changes = { ...none, state: 2 }) => publication({ id: uid(506), number: 6, createdAt: new Date(Date.parse(AT) + 60_000).toISOString(), changes: { since, ...changes } })
  expect(list([six(AT), five])).toContain(`Since number 5 of ${day}: 2 with another state.`)
  expect(list([six(AT, none), five])).toContain(`Nothing is different since number 5 of ${day}.`)
  expect(list([six(AT)])).toContain(`Since ${day}: 2 with another state.`)
})

test('the rules that are different say how, and how many more there are', () => {
  const rule = (change: 'new' | 'words' | 'state' | 'gone', n: number, text: string | null = 'A policy ends.') => ({ change, id: uid(n), ref: n === 2 ? null : `REQ-POL-${n}`, area: 'Claims', text })
  const html = render(<ChangedRules found={{ changes: { since: AT, new: 2, words: 1, state: 1, gone: 1 }, rules: [rule('new', 1), rule('words', 2), rule('state', 3), rule('gone', 4, null)] }} />)
  expect(textOf(html)).toBe('New REQ-POL-1 · Claims A policy ends. Other words Claims A policy ends. Another state REQ-POL-3 · Claims A policy ends. Gone REQ-POL-4 · Claims The rule is not in the text any more. And 1 more.')
  expect(textOf(render(<ChangedRules found={{ changes: { since: AT, new: 1, words: 0, state: 0, gone: 0 }, rules: [rule('new', 1)] }} />))).not.toContain('more')
})

test('a file is the one that was published, or it is not', () => {
  const says = (checked: Parameters<typeof CheckResult>[0]['checked']) => textOf(render(<CheckResult checked={checked} publications={[publication()]} />))
  expect(says({ name: 'rules.xlsx', is: 'read', sha256: file('excel').sha256 })).toBe(`Unchanged: rules.xlsx is the Excel file of number 3, published on ${day}.`)
  expect(says({ name: 'rules.xlsx', is: 'read', sha256: '0'.repeat(64) })).toBe('rules.xlsx is none of the files that were published here, or it was changed since.')
  expect(says({ name: 'rules.xlsx', is: 'reading' })).toBe('Reading the file')
  expect(says({ name: 'rules.xlsx', is: 'failed' })).toBe('The file could not be read. Choose it again.')
})
