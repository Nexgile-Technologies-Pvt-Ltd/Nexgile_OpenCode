/**
 * JSY-1.1 (#1087), JSY-4 (#1093): the words and rules of **Tickets** (`../model.ts`) and what a project's card shows
 * (`../TrackerCard.tsx`), with the English strings: each state with what it means for the copy, why a reading waits or
 * failed, the progress, the numbers to compare with Jira, who gets which button, and the details. The dialogs need a page:
 * `e2e/specs/specs-jira-tickets.e2e.ts` walks through them in Chromium.
 */
import { describe, expect, test } from 'bun:test'
import { KNOWLEDGE_CONNECTION_PROBLEMS, PlatformApiError, TRACKER_CATEGORIES, TRACKER_COMMENT_LEFT_OUT, TRACKER_COMMENT_READING, TRACKER_CONNECTION_KINDS, TRACKER_FIELD_KINDS, TRACKER_LIMITS, TRACKER_PROBLEMS, TRACKER_RUN_STATES, Tracker, TrackerDetail, TrackerRun } from '@nexgile/platform-client'
import { en, ORG_ID, PROJECT_ID, render, textOf } from '../../__tests__/fixtures'
import { CATEGORY_KEYS, COMMENT_OUT_KEYS, commentReadingKeys, commentReadings, didWords, failure, FIELD_KIND_KEYS, isWorking, namesIn, namesProblem, PHASE_WORDS, phaseOf, progressOf, projectHref, trackerProblem, waitKey } from '../model'
import { TrackerCard, type TrackerCardProps } from '../TrackerCard'
import { NextStep, WhereCard } from '../WhereTickets'
import { connectedHomes, homesToChoose, TRACKER_HOMES } from '../where-model'

const NOW = Date.parse('2026-12-23T12:00:00.000Z')
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const nothing = () => {}

const run = (over: Partial<TrackerRun> = {}): TrackerRun =>
  TrackerRun.parse({ id: id(9), kind: 'full', state: 'done', phase: 'checking', expected: 120, read: 120, added: 120, changed: 0, unchanged: 0, gone: 0, refused: 0, waiting: null, errorCode: null, startedAt: '2026-12-22T10:00:00.000Z', finishedAt: '2026-12-22T10:01:00.000Z', ...over })
const tracker = (over: Partial<Tracker> = {}): Tracker =>
  Tracker.parse({
    id: id(1), projectId: PROJECT_ID, kind: 'jira_cloud', connectionId: id(2), externalId: '10001', key: 'SHOP', name: 'Shop', address: 'https://fabrikam.atlassian.net',
    state: 'active', tickets: 120, gone: 0, seen: 120, lastReadAt: '2026-12-22T10:01:00.000Z', nextReadAt: '2026-12-24T11:01:00.000Z', run: run(), createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-22T10:01:00.000Z', ...over,
  })
const detail = (over: Partial<TrackerDetail> = {}): TrackerDetail =>
  TrackerDetail.parse({
    ...tracker(),
    fields: [{ id: 'customfield_1', name: 'Acceptance criteria', kind: 'text' }],
    types: [{ id: '1', name: 'Anforderung', level: 'item', tickets: 80 }, { id: '2', name: 'Epic', level: 'epic', tickets: 40 }],
    statuses: [{ id: '3', name: 'Erledigt', category: 'done', tickets: 1200 }, { id: '4', name: 'Odd', category: null, tickets: 0 }],
    ownFields: [], comments: COMMENTS, runs: [run(), run({ id: id(8), kind: 'changes', state: 'failed', errorCode: 'credential_refused' })], ...over,
  })
const LEFT_OUT = { limited: 0, bot: 0, status: 0, secret: 0, personal_data: 0, older: 0 }
const COMMENTS: TrackerDetail['comments'] = { enabled: true, read: 'open', bots: [], kept: 0, files: 0, leftOut: LEFT_OUT }
const open = (over: Partial<TrackerRun>) => run({ state: 'running', phase: 'reading', finishedAt: null, ...over })
const card = (over: Partial<Tracker> = {}, props: Partial<TrackerCardProps> = {}) =>
  render(<TrackerCard tracker={tracker(over)} locale="en" now={NOW} canManage running={null} problem={null} detail={null} mappingHref="/o/acme/projects/SHOP/settings/tickets?mapping=1" syncHref="/o/acme/projects/SHOP/settings/tickets?sync=1" onAction={nothing} onToggleDetail={nothing} {...props} />)
/** The actions of a card that can be pressed, and the others in brackets. */
const buttons = (html: string) => [...html.matchAll(/<button([^>]*data-tracker-action="(\w+)"[^>]*)>/g)].map(([, attrs, action]) => (attrs!.includes('aria-disabled="true"') ? `(${action})` : action))
const phaseIn = (html: string) => /data-tracker-phase="(\w+)"/.exec(html)![1]

describe('what a project is doing', () => {
  test('each state of the copy and of its last reading has its own words, and says what happens to the copy', () => {
    const cases: Array<[Partial<Tracker>, string, string]> = [
      [{ run: null, seen: null, lastReadAt: null, tickets: 0 }, 'first', 'The first reading starts in a moment.'],
      [{ run: open({}) }, 'reading', 'Reading'],
      [{ run: open({ state: 'waiting', waiting: { reason: 'too_many_requests', until: '2026-12-23T12:05:00.000Z' } }) }, 'waiting', 'Jira asked Nexgile to wait.'],
      [{ run: run({ state: 'failed', errorCode: 'project_gone' }) }, 'failed', 'This project is not there any more, or the account cannot see it. What was copied before stays, and it is tried again by itself.'],
      [{ run: run({ state: 'stopped' }) }, 'stopped', 'The next one goes on where it ended.'],
      [{}, 'ready', 'Up to date'],
      [{ state: 'paused' }, 'paused', 'Nothing is read until somebody resumes it.'],
      [{ state: 'connection_paused' }, 'connection_paused', 'The connection to Jira is paused'],
      [{ state: 'disconnected', connectionId: null, nextReadAt: null }, 'disconnected', 'The copy stays as it was.'],
    ]
    expect(cases.map(([, phase]) => phase).sort()).toEqual(Object.keys(PHASE_WORDS).sort())
    for (const [over, phase, words] of cases) {
      const html = card(over)
      expect([phase, phaseIn(html)]).toEqual([phase, phase])
      expect(textOf(html)).toContain(words)
      expect(textOf(html)).toContain(en(PHASE_WORDS[phaseOf(tracker(over))].key))
    }
    expect(cases.filter(([over]) => isWorking(tracker(over))).map(([, phase]) => phase)).toEqual(['first', 'reading'])
  })

  test('the progress: the names first, then so many of so many, then the look for missing ones', () => {
    const progress = (over: Partial<TrackerRun>) => progressOf(open(over)).share
    expect([progress({ phase: 'preparing' }), progress({ read: 30 }), progress({ read: 130 }), progress({ expected: null }), progress({ expected: 0, read: 0 }), progress({ phase: 'checking' })]).toEqual([null, 0.25, 1, null, null, null])
    const html = card({ run: open({ expected: 38_412, read: 1_500 }) })
    expect(textOf(html)).toContain('1,500 of 38,412 tickets read')
    expect(html).toMatch(/<progress[^>]*aria-label="How far Shop is read"/)
    expect(textOf(card({ run: open({ expected: null, read: 1 }) }))).toContain('1 ticket read')
    expect(card({ run: open({ phase: 'preparing' }) })).not.toContain('<progress')
    // a run that was open when the project was paused is not going on
    expect(card({ state: 'paused', run: open({}) })).not.toContain('data-tracker-progress')
  })

  test('every reason to wait or to fail that the contract names has a sentence, and an unknown one a general one', () => {
    const when = { when: '14:05' }
    for (const reason of ['too_many_requests', 'connection_waits', 'unreachable', 'turned_off']) expect([reason, waitKey(reason) === waitKey('something_new'), /^[A-Z].*\.$/.test(en(waitKey(reason), { tracker: 'Jira', ...when }))]).toEqual([reason, false, true])
    expect(en(waitKey('constructor'), when)).toBe('The reading waits. It goes on at 14:05.')
    for (const code of [...TRACKER_PROBLEMS, ...KNOWLEDGE_CONNECTION_PROBLEMS]) {
      const { key, values } = failure(code)
      const sentence = en(key, values)
      expect([code, sentence === key, /^[A-Z].*\.$/.test(sentence)]).toEqual([code, false, true])
    }
    // what is wrong with the connection is mended there, not here
    expect([failure('credential_expired').connection, failure('too_many_tickets').connection, failure(null).connection]).toEqual([true, false, false])
    expect(textOf(card({ run: run({ state: 'failed', errorCode: 'too_many_tickets' }) }))).toContain('This project has more than 100,000 tickets')
    const refused = card({ run: run({ state: 'failed', errorCode: 'credential_refused' }) })
    expect(textOf(refused)).toContain('The sign-in was refused.')
    expect(textOf(refused)).toContain('Check the connection in the settings, under Connections.')
  })

  test('each kind of field and each meaning of a status has a word', () => {
    expect([Object.keys(FIELD_KIND_KEYS), Object.keys(CATEGORY_KEYS)]).toEqual([[...TRACKER_FIELD_KINDS], [...TRACKER_CATEGORIES]])
    for (const key of [...Object.values(FIELD_KIND_KEYS), ...Object.values(CATEGORY_KEYS)]) expect(en(key)).not.toBe(key)
  })
})

describe('the card', () => {
  test('the numbers: the copy, the ones that left Jira, what the account sees, and what the last reading did', () => {
    const html = card({ tickets: 38_412, seen: 38_412, gone: 3, run: run({ kind: 'changes', added: 2, changed: 1, gone: 1 }) })
    const text = textOf(html)
    for (const part of ['38,412 tickets', 'and 3 that are not in this project any more', 'The account sees 38,412 tickets. Compare with the number in Jira.', '2 new, 1 changed, and 1 gone']) expect(text).toContain(part)
    expect(textOf(card({ run: run({ added: 0 }) }))).toContain('Nothing had changed')
    expect(didWords(run({ added: 0 }))).toEqual([])
    const fresh = textOf(card({ run: null, seen: null, lastReadAt: null, nextReadAt: null, tickets: 0 }))
    expect(fresh).toContain('Never')
    expect(fresh).not.toContain('The account sees')
    expect(textOf(card({ tickets: 1, seen: 1 }))).toContain('The account sees 1 ticket. Compare')
    // a ticket made here after the last reading is one that the account sees; an account without a project sees none
    expect(textOf(card({ tickets: 11, seen: 10 }))).toContain('The account sees 11 tickets. Compare')
    expect(textOf(card({ tickets: 13, seen: 13, state: 'disconnected' }))).not.toContain('The account sees')
    // tickets without their text are said, whatever the reading did else
    expect(textOf(card({ run: run({ refused: 2 }) }))).toContain('2 tickets came without their text')
    // the next reading only while one is planned and none is open
    expect(textOf(card({ nextReadAt: '2026-12-23T11:59:00.000Z' }))).toContain('In a moment')
    expect(textOf(card({ run: open({}) }))).not.toContain('Next')
  })

  test('the buttons of each state, and none of them for somebody who only reads', () => {
    expect(buttons(card())).toEqual(['read', 'fields', 'pause', 'remove'])
    expect(buttons(card({ run: open({}) }))).toEqual(['(read)', 'fields', 'pause', 'remove'])
    expect(buttons(card({ state: 'paused' }))).toEqual(['fields', 'resume', 'remove'])
    expect(buttons(card({ state: 'connection_paused' }))).toEqual(['fields', 'pause', 'remove'])
    expect(buttons(card({ state: 'disconnected' }))).toEqual(['remove'])
    expect(textOf(card({ state: 'disconnected' }))).toContain('Delete the copy')
    // while one runs the others wait
    expect(buttons(card({}, { running: 'pause' }))).toEqual(['(read)', '(fields)', '(pause)', '(remove)'])
    const reader = card({}, { canManage: false })
    expect(buttons(reader)).toEqual([])
    expect(reader).toContain('data-tracker-detail-toggle')
    // each says of which project it is
    for (const label of ['Read now: Shop', 'Own fields: Shop', 'Pause: Shop', 'Remove: Shop', 'Details of Shop']) expect(card()).toContain(`aria-label="${label}"`)
  })

  test('RPL-9: in a project that can only be read it is removed there, and nothing else; no next reading is announced', () => {
    for (const state of ['active', 'paused', 'connection_paused', 'disconnected'] as const) expect([state, buttons(card({ state }, { isOnlyRead: true }))]).toEqual([state, ['remove']])
    expect(buttons(card({}, { isOnlyRead: true, canManage: false }))).toEqual([])
    expect([textOf(card()), textOf(card({}, { isOnlyRead: true }))].map((text) => /\bNext\b/.test(text))).toEqual([true, false])
    // what the last reading did is no more how it is now
    const status = (html: string) => /data-tracker-status="">([^<]*)</.exec(html)![1]
    for (const of of [run(), run({ state: 'failed', errorCode: 'credential_refused' }), run({ state: 'stopped', errorCode: 'stopped' }), open({})]) {
      const html = card({ run: of }, { isOnlyRead: true })
      expect([status(html), html.includes('data-tracker-failed'), html.includes('data-tracker-progress'), html.includes('data-tracker-hint')]).toEqual(['Rests: read only', false, false, false])
    }
    expect(status(card({ state: 'disconnected' }, { isOnlyRead: true }))).toBe(status(card({ state: 'disconnected' })))
  })

  test('the details: types and statuses with what they mean, the own fields and the last readings', () => {
    const html = card({}, { detail: detail() })
    const text = textOf(html)
    for (const part of ['Anforderung', '80', 'Erledigt', 'Done', '1,200', 'Acceptance criteria', 'Every ticket, started', 'What changed, started', 'It failed.', 'The sign-in was refused.', 'Read: 120. New: 120. Changed: 0. Same: 0. Gone: 0.']) expect(text).toContain(part)
    expect(html).toContain('aria-expanded="true"')
    expect([...html.matchAll(/data-tracker-run="(\w+)"/g)].map(([, state]) => state)).toEqual(['done', 'failed'])
    const empty = textOf(card({}, { detail: detail({ types: [], statuses: [], fields: [], runs: [] }) }))
    expect(empty.match(/Known after the first reading\./g)).toHaveLength(3)
    expect(card({}, { detail: 'loading' })).toContain('data-specs-skeleton')
    expect(textOf(card({}, { detail: { key: 'specs.trackers.errors.gone' } }))).toContain('Somebody may have removed it.')
    // every state of a run is said
    for (const state of TRACKER_RUN_STATES) expect(textOf(card({}, { detail: detail({ runs: [run({ state })] }) }))).toMatch(/It (is running|waits|ended well|failed|was stopped)\./)
  })

  test('JSY-3: how many comments and files the copy has, and how many comments are not read, each with its reason', () => {
    const shown = (comments: Partial<TrackerDetail['comments']>) => card({}, { detail: detail({ comments: { ...COMMENTS, ...comments } }) })
    const out = (html: string) => [...html.matchAll(/data-tracker-comments-out="(\w+)"/g)].map(([, why]) => why)
    const html = shown({ kept: 1240, files: 1, leftOut: { ...LEFT_OUT, limited: 3, bot: 1200, older: 1 } })
    for (const part of ['Comments that everybody can read', '1,240 comments are copied.', '1 attached file is listed.', 'Not read:', '3 that only some people can read', '1,200 written by programs', '1 older one: only the newest 500 of a ticket are read']) expect(textOf(html)).toContain(part)
    expect(out(html)).toEqual(['limited', 'bot', 'older'])
    // nothing left out: nothing is said about it; no comments wanted, or the switch off: no numbers that would mislead
    expect(textOf(shown({ kept: 2 }))).not.toContain('Not read:')
    const none = shown({ read: 'none', leftOut: { ...LEFT_OUT, limited: 3 } })
    expect([textOf(none).includes('No comments'), none.includes('data-tracker-comments-kept'), out(none)]).toEqual([true, false, []])
    const off = shown({ enabled: false, kept: 5, leftOut: { ...LEFT_OUT, bot: 2 } })
    expect([textOf(off).includes('Comments are not read at the moment.'), off.includes('data-tracker-comments-kept'), out(off)]).toEqual([true, false, []])
    // each way to read and each reason has words, for one and for many
    for (const kind of TRACKER_CONNECTION_KINDS) for (const read of TRACKER_COMMENT_READING) for (const key of Object.values(commentReadingKeys(kind)[read])) expect(en(key)).not.toBe(key)
    for (const why of TRACKER_COMMENT_LEFT_OUT) for (const count of [1, 2]) expect(en(COMMENT_OUT_KEYS[why], { count, number: String(count) })).toMatch(new RegExp(`^${count} [a-z]`))
  })

  test('JSY-3: the button for comments: for who manages, while they are read at all, not on a copy that is cut off from Jira', () => {
    expect(buttons(card())).not.toContain('comments')
    expect(buttons(card({}, { commentsOn: true }))).toContain('comments')
    expect(buttons(card({ state: 'paused' }, { commentsOn: true }))).toContain('comments')
    expect(buttons(card({ state: 'disconnected', connectionId: null }, { commentsOn: true }))).not.toContain('comments')
    expect(buttons(card({}, { commentsOn: true, canManage: false }))).toEqual([])
  })

  test('JSY-3: the names of programs: one on each line, in any script, without repeated and empty ones', () => {
    expect(namesIn(' Build  Bot \r\n\n\tbuild bot\nРобот\n自動化\n🤖 Deploys')).toEqual(['Build Bot', 'Робот', '自動化', '🤖 Deploys'])
    expect([namesIn(''), namesIn(' \n\n ')]).toEqual([[], []])
    expect(namesProblem(Array.from({ length: TRACKER_LIMITS.bots }, (_, n) => `Bot ${n}`))).toBeNull()
    expect(en(namesProblem(Array.from({ length: TRACKER_LIMITS.bots + 1 }, (_, n) => `Bot ${n}`))!.key, { max: TRACKER_LIMITS.bots })).toBe(`At most ${TRACKER_LIMITS.bots} names.`)
    expect([namesProblem(['x'.repeat(255)]), namesProblem(['x'.repeat(256)])?.values]).toEqual([null, { max: 255 }])
  })

  test('its page in Jira opens beside the app; an address that is not https has no link', () => {
    expect(projectHref(tracker())).toBe('https://fabrikam.atlassian.net/browse/SHOP')
    expect(projectHref(tracker({ address: 'https://jira.fabrikam.test/jira', key: 'Ü/1' }))).toBe('https://jira.fabrikam.test/jira/browse/%C3%9C%2F1')
    expect(card()).toMatch(/<a href="https:\/\/fabrikam\.atlassian\.net\/browse\/SHOP" target="_blank" rel="noopener noreferrer nofollow"/)
    for (const address of ['http://jira.fabrikam.test', 'javascript:alert(1)//', 'nowhere']) expect([...card({ address }).matchAll(/<a [^>]*>/g)].filter(([link]) => !/data-tracker-(mapping|sync)-link/.test(link))).toEqual([])
  })

  test('names that try to be markup are text', () => {
    const bad = '<img src=x onerror=alert(1)>'
    const html = card({ name: bad, key: '<b>K</b>' }, { detail: detail({ types: [{ id: '1', name: bad, level: 'item', tickets: 1 }], fields: [{ id: 'f', name: bad, kind: 'text' }] }) })
    expect(html).not.toMatch(/<img|<b>/)
    expect(textOf(html).split(bad).length).toBeGreaterThan(3)
  })
})

describe('JSY-4: a project of Azure DevOps', () => {
  const azure = { kind: 'azure_devops' as const, key: 'Rückgaben & Zahlung', name: 'Rückgaben & Zahlung', address: 'https://dev.azure.com/fabrikam' }

  test('the card names Azure DevOps wherever it names Jira for a project of Jira, and links to the project there', () => {
    const cards: Array<[Partial<Tracker>, Partial<TrackerCardProps>?]> = [[{ gone: 1 }], [{ state: 'connection_paused' }], [{ state: 'disconnected', connectionId: null }], [{ run: run({ state: 'failed', errorCode: 'project_gone' }) }], ...['too_many_requests', 'connection_waits', 'unreachable'].map((reason): [Partial<Tracker>] => [{ run: open({ state: 'waiting', waiting: { reason, until: '2026-12-23T12:05:00.000Z' } }) }]), [{}, { detail: detail() }]]
    for (const [over, props] of cards) {
      const [ofJira, ofAzure] = [textOf(card(over, props)), textOf(card({ ...over, ...azure }, { ...props, ...(props?.detail ? { detail: detail(azure) } : {}) }))]
      expect(ofJira).toContain('Jira')
      expect(ofAzure).not.toContain('Jira')
      expect(ofAzure).toContain('Azure DevOps')
    }
    // a project there has no key, so its name stands once
    expect(textOf(card(azure)).match(/Rückgaben & Zahlung/g)).toHaveLength(1)
    expect(textOf(card())).toContain('SHOP')
    expect(projectHref({ ...azure })).toBe('https://dev.azure.com/fabrikam/R%C3%BCckgaben%20%26%20Zahlung')
    expect(projectHref(tracker())).toBe('https://fabrikam.atlassian.net/browse/SHOP')
  })

  test('a sign-in that Azure DevOps refused is said in its words', () => {
    const refused = (over: Partial<Tracker>) => textOf(card({ run: run({ state: 'failed', errorCode: 'credential_refused' }), ...over }))
    expect(refused(azure)).toContain('Azure DevOps refused the sign-in.')
    expect(refused({})).toContain('The sign-in was refused.')
  })

  test('its comments have no groups that alone can read them: none or all, and a choice that was made stays', () => {
    expect(commentReadings('azure_devops', 'open')).toEqual(['none', 'open'])
    expect(commentReadings('azure_devops', 'all')).toEqual(['none', 'open', 'all'])
    expect(commentReadings('jira_cloud', 'open')).toEqual([...TRACKER_COMMENT_READING])
    expect(en(commentReadingKeys('azure_devops').open.name)).toBe('All comments')
    expect(en(commentReadingKeys('jira_datacenter').open.name)).toBe('Comments that everybody can read')
  })
})

describe('a repository of GitHub and a project of GitLab', () => {
  const github = { kind: 'github_issues' as const, key: 'shop', name: 'shop', address: 'https://github.com/Contoso' }
  const gitlab = { kind: 'gitlab_issues' as const, key: 'contoso/web/shop', name: 'Shop', address: 'https://gitlab.fabrikam.test/git' }

  test.each([[github, 'GitHub'], [gitlab, 'GitLab']] as const)('the card names it wherever it names Jira for a project of Jira (%o)', (of, name) => {
    for (const over of [{ gone: 1 }, { state: 'connection_paused' as const }, { state: 'disconnected' as const, connectionId: null }, { run: run({ state: 'failed', errorCode: 'project_gone' }) }, { run: run({ state: 'failed', errorCode: 'credential_refused' }) }]) {
      const text = textOf(card({ ...over, ...of }))
      expect(text).not.toMatch(/Jira|Azure|\{\{/)
      expect(text).toContain(name)
    }
  })

  test('its page is the list of its issues, and the groups of GitLab stay a path', () => {
    expect(projectHref(github)).toBe('https://github.com/Contoso/shop/issues')
    expect(projectHref(gitlab)).toBe('https://gitlab.fabrikam.test/git/contoso/web/shop/-/issues')
    expect(projectHref({ ...gitlab, key: 'contoso/Räder & Teile' })).toBe('https://gitlab.fabrikam.test/git/contoso/R%C3%A4der%20%26%20Teile/-/issues')
  })

  test('comments: GitHub has none for a few, GitLab has notes that only the team reads', () => {
    expect([commentReadings('github_issues', 'open'), commentReadings('gitlab_issues', 'open')]).toEqual([['none', 'open'], [...TRACKER_COMMENT_READING]])
    expect(en(commentReadingKeys('github_issues').open.name)).toBe('All comments')
  })
})

describe('where do your tickets live?', () => {
  const kinds = TRACKER_HOMES.map((home) => home.kind)

  test('the trackers to choose from, one is chosen, and its three levels under it', () => {
    expect(kinds).toEqual(['jira', 'azure_devops', 'github', 'gitlab', 'linear'])
    for (const kind of kinds) {
      const html = render(<WhereCard kind={kind} onChoose={nothing} />)
      expect([...html.matchAll(/data-where="(\w+)"/g)].map((m) => m[1]!)).toEqual(kinds)
      expect([...html.matchAll(/<input[^>]*>/g)].filter(([input]) => input.includes('checked')).map(([input]) => /value="(\w+)"/.exec(input)![1])).toEqual([kind])
      expect(html.match(/<dt>/g)).toHaveLength(3)
      expect(textOf(html)).not.toMatch(/specs\.|\{\{/)
    }
    expect(textOf(render(<WhereCard kind="jira" onChoose={nothing} />))).toContain('Bitbucket')
  })

  test('DOR-8: Linear is one of them only while agents work in tickets, or when it is connected already', () => {
    const without = kinds.filter((kind) => kind !== 'linear')
    expect(homesToChoose(false).map((home) => home.kind)).toEqual(without)
    expect(homesToChoose(false, new Set(['jira'] as const)).map((home) => home.kind)).toEqual(without)
    expect(homesToChoose(false, new Set(['linear'] as const)).map((home) => home.kind)).toEqual(kinds)
    expect(homesToChoose(true).map((home) => home.kind)).toEqual(kinds)
    const html = render(<WhereCard kind="jira" homes={homesToChoose(false)} onChoose={nothing} />)
    expect([...html.matchAll(/data-where="(\w+)"/g)].map((m) => m[1]!)).toEqual(without)
    expect(projectHref({ kind: 'linear', address: 'https://linear.app/contoso', key: 'ENG' })).toBe('https://linear.app/contoso/team/ENG/all')
    expect(commentReadings('linear', 'open')).toEqual(['none', 'open'])
  })

  test('the next step: the projects when it is connected, else its form and the guide for its administrator', () => {
    for (const { kind, connects } of TRACKER_HOMES) {
      const step = (connected: boolean) => render(<NextStep kind={kind} connected={connected} orgSlug="acme" onAdd={nothing} />)
      expect(step(true)).toContain('data-tracker-add')
      expect(step(true)).not.toContain('data-tracker-connect')
      expect(step(false)).not.toContain('data-tracker-add')
      expect(step(false)).toContain(`?connect=${connects}"`)
      expect(step(false)).toMatch(new RegExp(`href="/guides/connect-[a-z-]+" target="_blank" rel="noopener"`))
    }
  })

  test('what the organisation has connected, whatever the state of the connection and its form (Cloud or its own server)', () => {
    expect([...connectedHomes([{ kind: 'jira_datacenter' }, { kind: 'sharepoint' }, { kind: 'gitlab_issues' }, { kind: 'jira_cloud' }])]).toEqual(['jira', 'gitlab'])
    expect(connectedHomes([{ kind: 'confluence_cloud' }]).size).toBe(0)
    expect([...connectedHomes(TRACKER_CONNECTION_KINDS.map((kind) => ({ kind })))].sort()).toEqual([...kinds].sort())
  })
})

describe('a call that failed', () => {
  const said = (code: string, details?: Record<string, unknown>, status = 409, retryAfterSeconds?: number) => {
    const found = trackerProblem(new PlatformApiError({ status, code: code as never, message: 'no', details, ...(retryAfterSeconds ? { retryAfterSeconds } : {}) } as never))
    return en(found.key, found.values)
  }
  test('each reason of the server in the words of this page', () => {
    expect(said('conflict', { reason: 'already_there' })).toBe('This project is copied here already.')
    expect(said('conflict', { reason: 'paused' })).toBe('This project is paused. Resume it first.')
    expect(said('conflict', { reason: 'connection_paused' })).toBe('The connection of this project is paused. Resume it in the settings, under Connections.')
    expect(said('conflict', { reason: 'disconnected' })).toBe('This project is not connected any more.')
    expect(said('conflict', { reason: 'project_gone' })).toBe('This project is not there any more, or the account cannot see it.')
    expect(said('conflict', { reason: 'too_many_requests' })).toBe('It asked Nexgile to wait. Try again in a few minutes.')
    expect(said('conflict', { reason: 'a_newer_word' })).toBe('It did not work. Try again in a few minutes.')
    expect(said('conflict')).toBe('The reading did not work.')
    expect(said('limit_reached', { limit: 'trackers_per_project' }, 422)).toBe('One project can have the tickets of 20 projects at most. Remove one first.')
    expect(said('feature_disabled', undefined, 403)).toBe('Reading tickets is turned off for now. What was copied stays.')
    expect(said('not_found', undefined, 404)).toBe('This is not there any more. Somebody may have removed it.')
    expect(said('rate_limited', { limit: 'tracker_ask', retryAfterSeconds: 130 }, 429)).toMatch(/^It was read a moment ago\. Try again in \d minutes?\.$/)
    expect(trackerProblem(new PlatformApiError({ status: 403, code: 'forbidden', message: 'no' } as never)).notAllowed).toBe(true)
  })
  test('nothing of an organisation reaches the words', () => {
    expect(said('conflict', { reason: ORG_ID })).not.toContain(ORG_ID)
  })
})
