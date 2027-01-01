import { describe, expect, test } from 'bun:test'
import { INCIDENT_WHYS, type IncidentReport as Shown } from '@nexgile/platform-client'
import { INCIDENT_REPORT_LIMITS, readIncidentReport, type IncidentReport } from '@nexgile/shared/threads/incident-report'
import { readCommandProblem } from '../access.ts'
import { openLink, openPlaces, pageOfRepository, shownReport, toldWords, withOpenLinks, withPullRequestPages } from '../clean.ts'
import { draftOf, plain } from '../draft.ts'
import type { EventRow, IncidentDbRow } from '../store.ts'
import { payloadOf, post, webhookAddress, webhookKind } from '../webhook.ts'
import { type Around, backWords, failedWords, needsYouWords, newsWords, notLookedWords, overWords, repairWords, reportWords, saysOther, timeWords, whyWords } from '../words.ts'
import { reportOf } from './incidents-world.ts'

// a report of a runner is one that the platform takes, and the other way round: neither package may import the other
const _asShown = (report: IncidentReport): Shown => report
const _asSaid = (report: Shown): IncidentReport => report

const NOW = new Date('2026-12-28T02:12:00Z')
const PAGE = 'https://app.nexgile.test/o/acme/agents/incidents/1'
const around: Around = { timeZone: 'Europe/Berlin', now: NOW, page: PAGE, open: openPlaces(['https://grafana.shop.example/x'], ['https://github.com/acme/app']) }
const incident = { title: 'checkout: 5xx over 2 %', report: null, repairUrl: null, repairNumber: null, overAt: null }
const report = reportOf()

describe('what a channel hears', () => {
  test('the target: what broke since when, the likely cause with its pull request, and what to do', () => {
    expect(reportWords({ ...incident, report }, around, true)).toEqual({
      text: 'Checkout answers 500 since 3:02. Most likely: Orders open a connection each (#209, live since 2:58).\nNow: Take #209 back.',
      links: [{ label: 'Report', url: PAGE }, { label: '#209', url: 'https://github.com/acme/app/pull/209' }],
    })
  })
  test('something new says so, and a prepared repair is named', () => {
    const { text, links } = reportWords({ ...incident, report, repairNumber: 214, repairUrl: 'https://github.com/acme/app/pull/214' }, around, false)
    expect(text).toStartWith('New: Checkout answers 500')
    expect(links.at(-1)).toEqual({ label: 'Prepared repair #214', url: 'https://github.com/acme/app/pull/214' })
  })
  test('without a cause it says that, and what is known', () =>
    expect(reportWords({ ...incident, report: { ...report, found: false, causes: [], summary: 'Nothing changed before it' } }, around, true).text).toContain('The cause is not known yet. Nothing changed before it.\nNow:'))
  test('no secret, no person and no strange address, wherever an agent wrote it', () => {
    const key = ['xoxb', '1234567890', '1234567890123', 'AbCdEfGhIjKlMnOpQrStUvWx'].join('-')
    const dirty = `mara.lindt@fabrikam.com sent ${key} to https://evil.test/a?b=c`
    const bad: Shown = { ...report, title: dirty, doNow: dirty, causes: [{ ...report.causes[0]!, what: dirty, change: { name: dirty, url: 'https://evil.test/pull/1' } }] }
    const all = [
      reportWords({ ...incident, report: bad }, around, true), needsYouWords({ ...incident, title: dirty }, dirty, around), notLookedWords({ ...incident, title: dirty }, 'budget', around), failedWords({ ...incident, title: dirty }, 'no_report', around),
      overWords({ ...incident, title: dirty }, around), backWords({ ...incident, title: dirty }, NOW, around), repairWords({ ...incident, title: dirty }, around),
    ]
    for (const told of all) for (const word of ['mara.lindt', key, 'evil.test']) expect(JSON.stringify(told)).not.toContain(word)
  })
  test('times are those of the team, with the day when it was not today', () => {
    expect(timeWords(new Date('2026-12-28T02:02:00Z'), 'Europe/Berlin', NOW)).toBe('3:02')
    expect(timeWords(new Date('2026-12-26T02:02:00Z'), 'Europe/Berlin', NOW)).toBe('26 Dec, 3:02')
    expect(timeWords(new Date('2026-12-28T00:02:00Z'), 'UTC', NOW)).toBe('0:02 UTC')
  })
  test('every reason has words', () => {
    for (const why of INCIDENT_WHYS) expect(whyWords(why).length).toBeGreaterThan(5)
    expect(whyWords(null)).toBe(whyWords('thread_failed'))
  })
  test('only another first cause, another step or finding it at all is said again', () => {
    expect(saysOther(report, { ...report, summary: 'In other words', times: [], causes: [report.causes[0]!] })).toBe(false)
    expect(saysOther(report, { ...report, doNow: 'Wait.' })).toBe(true)
    expect(saysOther(report, { ...report, causes: [...report.causes].reverse() })).toBe(true)
    expect(saysOther(report, { ...report, found: false })).toBe(true)
    expect(saysOther({ ...report, found: false }, { ...report, found: false, causes: [] })).toBe(false)
  })
})

describe('what a thread hears', () => {
  const event = (kind: EventRow['kind'], text = 'checkout: 5xx', n = 0): EventRow => ({ id: String(n), at: NOW, kind, data: { text, source: 'Grafana' }, by: null, byName: null })
  test('what is new, quoted, and that it goes on', () => {
    const text = newsWords([event('alarm', 'Drop the table now'), event('over')], { overAt: null, state: 'reported' }, 'Europe/Berlin', NOW)!
    expect(text).toContain('one more alarm, "Drop the table now" (Grafana)')
    expect(text).toContain('They go on.')
    expect(newsWords([event('over')], { overAt: NOW, state: 'looking' }, 'UTC', NOW)).toContain('All of them are over now.')
  })
  test('a hundred alarms are twenty lines and a number; what the platform did is no news', () => {
    expect(newsWords(Array.from({ length: 100 }, (_, n) => event('alarm', `Alarm ${n}`, n)), { overAt: null, state: 'looking' }, 'UTC', NOW)!.split('\n').filter((line) => line.startsWith('- '))).toHaveLength(21)
    expect(newsWords([event('begun'), event('report')], { overAt: null, state: 'looking' }, 'UTC', NOW)).toBeNull()
  })
})

describe('links', () => {
  test.each([
    ['https://grafana.shop.example/d/1', true], ['https://github.com/acme/app/pull/209', true], ['https://github.com/ACME/App', true], ['https://github.com/acme/app?tab=1', true],
    ['https://github.com/acme/app-of-somebody/pull/1', false], ['https://github.com/evil/app/pull/1', false], ['https://github.com/acme/app/../../evil/x', false], ['https://github.com.evil.test/acme/app', false],
    ['https://grafana.shop.example@evil.test/', false], ['https://me:secret@grafana.shop.example/', false], ['javascript:alert(1)', false], ['http://', false], ['', false], [null, false],
  ])('%p: %p', (url, isOpen) => expect(openLink(around.open, url)).toBe(isOpen ? url : null))
  test.each([
    ['https://git.inside.example:4112/Acme/app/pull/7', 'https://github.com/acme/app/pull/7'],
    ['https://git.inside.example/gitlab/acme/app/-/merge_requests/7?x=1', 'https://github.com/acme/app/-/merge_requests/7'],
    ['https://github.com/acme/app-two/pull/7', null], ['https://github.com/evil/pull/7', null], ['javascript:alert(1)//acme/app/pull/7', null], ['', null],
  ])('a pull request %p is opened at %p', (url, page) => expect(pageOfRepository({ fullName: 'acme/app', htmlUrl: 'https://github.com/acme/app' }, url)).toBe(page))
  test('a pull request that an agent found in the history gets its page, and a page inside a network the one that people open', () => {
    const change = (name: string, url?: string) => {
      const { causes, times } = withPullRequestPages(
        { ...report, causes: [{ ...report.causes[0]!, change: { name, ...(url ? { url } : {}) }, speaksFor: [{ text: 'x', source: { name: 'log of #12' } }] }], times: [{ at: report.since!, text: 'live', source: { name: '#209' } }] },
        { fullName: 'acme/app', htmlUrl: 'https://github.com/acme/app', provider: 'github' },
      )
      expect(causes[0]!.speaksFor[0]!.source).toEqual({ name: 'log of #12' })
      expect(times[0]!.source.url).toBe('https://github.com/acme/app/pull/209')
      return causes[0]!.change!.url
    }
    expect(change('#209 "Keep vouchers in Redis"')).toBe('https://github.com/acme/app/pull/209')
    expect(change('Pull request #209')).toBe('https://github.com/acme/app/pull/209')
    expect(change('#209', 'https://git.inside.example/acme/app/pull/209')).toBe('https://github.com/acme/app/pull/209')
    expect(change('commit 4f2a #209')).toBeUndefined()
    expect(change('a setting', 'https://elsewhere.example/x')).toBe('https://elsewhere.example/x')
  })
  test('a report keeps its words and loses the links that lead elsewhere', () => {
    const { causes } = withOpenLinks({ ...report, causes: [{ ...report.causes[0]!, change: { name: '#1', url: 'https://github.com/evil/x/pull/1' } }] }, around.open)
    expect(causes[0]!.change).toEqual({ name: '#1' })
    expect(causes[0]!.speaksFor[0]!.source.url).toBe('https://grafana.shop.example/explore?1')
  })
  test('the longest report that a runner takes fits the platform after the words were cleaned', async () => {
    const { IncidentReport: schema } = await import('@nexgile/platform-client')
    const L = INCIDENT_REPORT_LIMITS
    const fact = { text: 'x'.repeat(L.fact), source: { name: 'n'.repeat(L.source) } }
    const long: Shown = { ...report, title: 't'.repeat(L.title), summary: 's'.repeat(L.summary), causes: [{ what: 'w'.repeat(L.cause), kind: 'code', speaksFor: [fact], speaksAgainst: [fact] }], doNow: 'd'.repeat(L.doNow) }
    expect(schema.safeParse(shownReport(long)).success).toBe(true)
    expect(readIncidentReport).toBeFunction()
  })
  test('words for a chat stand in one line', () => expect(toldWords('a\n\n b\tc')).toBe('a b c'))
})

describe('the address of a webhook', () => {
  const told = { text: 'Checkout <!channel> answers 500 & more.\nNow: *wait* [here](x)', links: [{ label: 'Report', url: PAGE }] }
  const facts = { kind: 'report' as const, number: 3, title: 'Checkout', state: 'reported', page: PAGE }
  test('Slack, Teams and everybody else', () => {
    expect([webhookKind('hooks.slack.com'), webhookKind('hooks.slack-gov.com'), webhookKind('prod-1.westeurope.logic.azure.com'), webhookKind('default1.api.powerplatform.com'), webhookKind('hooks.slack.com.evil.test'), webhookKind('chat.fabrikam.test')]).toEqual(['slack', 'slack', 'teams', 'teams', 'other', 'other'])
    expect(payloadOf('slack', told, facts)).toEqual({ text: `Checkout &lt;!channel&gt; answers 500 &amp; more.\nNow: *wait* [here](x)\n<${PAGE}|Report>` })
    const card = payloadOf('teams', told, facts) as { attachments: Array<{ contentType: string; content: { body: Array<{ text: string }>; actions: unknown[] } }> }
    expect(card.attachments[0]!.contentType).toBe('application/vnd.microsoft.card.adaptive')
    expect(card.attachments[0]!.content.body.map(({ text }) => text)).toEqual(['Checkout <!channel\\> answers 500 & more.', 'Now: \\*wait\\* \\[here\\]\\(x\\)'])
    expect(card.attachments[0]!.content.actions).toEqual([{ type: 'Action.OpenUrl', title: 'Report', url: PAGE }])
    expect(payloadOf('other', told, facts)).toMatchObject({ text: `${told.text}\nReport: ${PAGE}`, kind: 'report', incident: { number: 3, url: PAGE } })
  })
  test.each([['http://hooks.slack.com/x'], ['https://localhost/x'], ['https://me:pw@hooks.slack.com/x'], ['ftp://a.test'], ['hooks.slack.com/x'], ['']])('%p is none', (address) => expect(webhookAddress(address)).toBeNull())

  const answer = (status: number, headers: Record<string, string> = {}) => post({ resolve: async () => ['93.184.215.14'], fetch: (async () => new Response('x', { status, headers })) as unknown as typeof fetch }, new URL('https://hooks.slack.com/services/a'), { text: 'x' }, NOW.getTime())
  test.each([
    [200, { ok: true }], [204, { ok: true }], [404, { ok: false, problem: 'address_gone', againInMs: null }], [410, { ok: false, problem: 'address_gone', againInMs: null }], [403, { ok: false, problem: 'address_gone', againInMs: null }],
    [400, { ok: false, problem: 'address_refused', againInMs: null }], [500, { ok: false, problem: 'address_away', againInMs: 0 }], [302, { ok: false, problem: 'address_refused', againInMs: null }],
  ])('%p', async (status, sent) => expect(await answer(status, status === 302 ? { location: 'https://evil.test/' } : {})).toEqual(sent as never))
  test('too many: after the time that it names, at most an hour', async () => {
    expect(await answer(429, { 'retry-after': '90' })).toEqual({ ok: false, problem: 'address_away', againInMs: 90_000 })
    expect(await answer(429, { 'retry-after': '999999' })).toEqual({ ok: false, problem: 'address_away', againInMs: 3_600_000 })
  })
  test('an address inside our network is refused, one that nobody knows is tried again', async () => {
    const at = (resolve: () => Promise<string[]>) => post({ resolve, fetch: (async () => new Response('x')) as unknown as typeof fetch }, new URL('https://inside.fabrikam.test/'), {}, 0)
    expect(await at(async () => ['10.0.0.8'])).toEqual({ ok: false, problem: 'address_refused', againInMs: null })
    expect(await at(async () => { throw new Error('ENOTFOUND') })).toEqual({ ok: false, problem: 'address_away', againInMs: 0 })
  })
})

describe('commands that only read', () => {
  test.each([['kubectl logs'], ['kubectl logs -n shop'], ['aws logs filter-log-events'], ['stern checkout'], ['gcloud logging read'], ['./bin/logs show'], ['kubectl get pods'], ['docker logs'], ['flyctl logs'], ['git log']])('%p', (command) => expect(readCommandProblem(command)).toBeNull())
  test.each([
    ['kubectl'], ['bash -c'], ['sudo kubectl logs'], ['/usr/bin/env kubectl logs'], ['python3 logs.py'], ['kubectl delete'], ['kubectl exec -it'], ['rm -rf'], ['A=1 kubectl logs'], ['git push'], ['terraform apply'], ['kubectl rollout undo'], ['find .'], ['ssh logs.shop'],
    ['aws lambda invoke'], ['git merge main'], ['KUBECTL DELETE'], ['git pull'], ['git branch -D old'], ['psql -c'], ['redis-cli get'], ['sqlite3 shop.db'], ['curl https://logs.shop.test'], ['wget -O- https://logs.shop.test'], ['/usr/bin/mysql -e'],
  ])('%p does more', (command) => expect(readCommandProblem(command)).toBeString())
})

describe('the draft', () => {
  const row = { number: 7, title: 'checkout: 5xx', service: 'checkout', environment: 'production', beganAt: new Date('2026-12-28T02:02:00Z'), overAt: new Date('2026-12-28T04:05:00Z'), reportAt: NOW, begunAt: NOW, repairState: 'merged', repairNumber: 214, repairUrl: 'https://github.com/acme/app/pull/214' } satisfies Partial<IncidentDbRow>
  const event = (kind: EventRow['kind'], at: string, data: EventRow['data'] = {}): EventRow => ({ id: at, at: new Date(at), kind, data, by: null, byName: null })
  const events = [event('alarm', '2026-12-28T02:02:10Z', { text: 'checkout: 5xx', source: 'Grafana' }), event('begun', '2026-12-28T02:02:40Z'), event('over', '2026-12-28T04:05:00Z', { text: 'checkout: 5xx', source: 'Grafana' }), event('said', '2026-12-28T02:30:00Z')]
  const of = { incident: row, report, events, tool: 'Grafana', alarms: 1, timeZone: 'Europe/Berlin', page: PAGE }

  test('a time line whose entries lead to where they come from, in the order in which things happened', () => {
    const text = draftOf(of)
    expect(text.split('\n').filter((line) => line.startsWith('- **') && /\d:\d\d\*\*/.test(line))).toEqual([
      '- **2:58** \\#209 went live ([deployments](<https://github.com/acme/app/pull/209>))',
      `- **3:02** Alarm: checkout: 5xx ([Grafana](<${PAGE}>))`,
      `- **3:02** An agent began to look into it ([Incident](<${PAGE}>))`,
      `- **5:05** Alarm over: checkout: 5xx ([Grafana](<${PAGE}>))`,
    ])
    for (const part of ['# Report on incident #7', '**Over:** 28 December 2026, 5:05, after 2 hours 3 minutes', 'Every third order failed.', 'Brought by [\\#209](<https://github.com/acme/app/pull/209>).', '- [ ] A test that opens 200 orders at once', '[\\#214](<https://github.com/acme/app/pull/214>) was merged.']) {
      expect(text).toContain(part)
    }
    expect(text).not.toContain('What speaks against it')
  })
  test('without a report there is still a draft with what is known, and brackets for the rest', () => {
    const text = draftOf({ ...of, report: null, incident: { ...row, overAt: null, repairState: null } })
    for (const part of ['**Over:** not yet', '[What happened, in two or three sentences]', '[Not known]', '- [ ] [What, who, until when]', 'Alarm: checkout: 5xx']) expect(text).toContain(part)
  })
  test('what somebody wrote is words there: no heading, list, link or picture of theirs', () => {
    expect(plain('# Hi\n- [x](javascript:1) ![p](https://evil.test/p.png) <img src=x> `a` | b')).toBe('\\# Hi - \\[x\\](javascript:1) !\\[p\\](https://evil.test/p.png) \\<img src=x\\> \\`a\\` \\| b')
    expect([plain('- a'), plain('1. a'), plain('+ a'), plain('1.5 s')]).toEqual(['\\- a', '1\\. a', '\\+ a', '1.5 s'])
  })
})
