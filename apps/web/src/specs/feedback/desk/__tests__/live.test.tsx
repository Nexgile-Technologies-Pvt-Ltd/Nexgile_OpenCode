/**
 * A theme that is live, and one that came back (FDB-3), with the real English strings: since when, the message with the button that
 * sends it, who was told and what became of the emails, what a Viewer sees, both versions side by side, and the line in Connected.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import type { Theme, ThemeDetail, ThemeLiveState, ThemeTell, ThemeTellPerson, ThemeTold } from '@nexgile/platform-client'
import { en, render, textOf } from '../../../__tests__/fixtures'
import { isForgettable } from '../../ForgetSender'
import { item, NOT_LIVE, theme, uuid } from '../../__tests__/fixtures'
import { WhenLive } from '../Connected'
import { deliveryWords, isUnderWay, liveProblem, markDays, messageProblems, toldWords, waysWords } from '../live-model'
import { CameBackBox, LiveBox, type LiveBoxProps } from '../LiveBox'
import { growingThemes, returnedKey, themeChip } from '../model'
import { detail } from './fixtures'

const NOW = Date.parse('2027-01-14T12:00:00.000Z')
const SINCE = '2027-01-12T09:00:00.000Z'
const SCRIPT = '<script>alert(1)</script>'
const noop = () => {}
const t = (key: string, values?: Record<string, unknown>) => en(key, values)

const now = (o: Partial<NonNullable<ThemeLiveState['now']>> = {}): NonNullable<ThemeLiveState['now']> => ({ id: uuid('11fe', 1), since: SINCE, source: 'release', version: '4.12', by: null, ...o })
const DRAFT = { subject: 'Fixed: The basket is empty', words: 'You told us about this: The basket is empty.\n\nIt has been fixed since 12 January.' }
const tell = (o: Partial<ThemeTell> = {}): ThemeTell => ({ emails: 4, members: 2, people: [], more: 0, silent: 0, tickets: [], draft: DRAFT, goesOutAt: null, ...o })
const told = (o: Partial<ThemeTold> = {}): ThemeTold => ({ at: '2027-01-14T10:00:00.000Z', by: { userId: uuid('0501', 1), name: 'Mia Member' }, byItself: false, emails: 4, members: 2, waiting: 0, retrying: 0, failed: 0, again: 0, message: DRAFT, ...o })
const box = (live: Partial<ThemeLiveState>, o: Partial<LiveBoxProps> = {}, more: Partial<ThemeDetail> = {}) =>
  render(<LiveBox orgSlug="acme" from="Rain & Lamps" projectKey="SHOP" theme={detail({ theme: { status: 'shipped', ...more }, live: { now: now(), ...live } })} canTriage now={NOW} busy={null} problem={null} onSend={noop} onHold={noop} {...o} />)

describe('a theme that is live', () => {
  test('since when, with which version, and the draft with one button that says how many people get it', () => {
    const markup = box({ tell: tell({ silent: 3 }) })
    const text = textOf(markup)
    expect(text).toContain('Live since January 12, with 4.12')
    expect(text).toContain('All of its work is done and in a release.')
    expect(text).toContain('Tell the 6 people who wrote')
    expect(markup).toContain('value="Fixed: The basket is empty"')
    expect(text).toContain('It has been fixed since 12 January.')
    expect(text).toContain('Send to 6 people')
    expect(text).toContain('4 by email, 2 in Nexgile')
    expect(text).toContain('3 people hear nothing: they left no address, or did not agree that you write back.')
    // both fields have their own name, and nothing says that somebody was told
    expect([...markup.matchAll(/<label for="([^"]+)"/g)].every(([, id]) => markup.includes(`id="${id}"`))).toBe(true)
    expect(markup).not.toContain('data-desk-told')
    expect(markup).not.toContain('data-desk-goes-out')
  })

  test('says who the email comes from, while there is one and the organisation has a name for people outside', () => {
    expect(textOf(box({ tell: tell() }))).toContain('The email comes from “Rain & Lamps”, sent through Nexgile.')
    expect(textOf(box({ tell: tell({ emails: 0 }) }))).not.toContain('The email comes from')
    expect(textOf(box({ tell: tell() }, { from: null }))).not.toContain('The email comes from')
  })

  test('said by a person, without a version, in another year; one person alone', () => {
    const text = textOf(box({ now: now({ source: 'person', version: null, since: '2026-12-31T23:59:59.999Z', by: { userId: uuid('0501', 1), name: `Mia ${SCRIPT}` } }), tell: tell({ emails: 1, members: 0, silent: 1 }) }))
    expect(text).toContain('Live since December 31, 2026')
    expect(text).toContain(`Mia ${SCRIPT} marked it as live.`)
    expect(text).toContain('Tell the person who wrote')
    expect(text).toContain('Send to 1 person')
    expect(text).toContain('1 by email')
    expect(text).toContain('1 person hears nothing')
    expect(box({ now: now({ source: 'person', by: null }), tell: tell() })).not.toContain('<script>')
    expect(textOf(box({ now: now({ source: 'person', by: null }) }))).toContain('It was marked as live.')
  })

  test('while it is on its way a second press does nothing, and the page says that it waits', () => {
    const markup = box({ tell: tell() }, { busy: 'send' })
    expect(markup).toMatch(/<button[^>]*aria-disabled="true"[^>]*data-desk-send/)
    expect(textOf(markup)).toContain(en('specs.pieces.waiting'))
  })

  test('sent: who, when, how many, the message, and where to let the next one go by itself', () => {
    const markup = box({ told: told(), tell: tell({ emails: 0, members: 0 }) })
    const text = textOf(markup)
    expect(text).toContain('Mia Member told 6 people 2 hours ago. 4 by email, 2 in Nexgile')
    expect(text).toContain('Fixed: The basket is empty')
    expect(markup).not.toContain('data-desk-send')
    expect(markup).not.toContain('data-desk-delivery')
    expect(markup).toContain('href="/o/acme/specs/SHOP/feedback/connect?open=form"')
    // the server's clock may be a little ahead of ours
    expect(textOf(box({ told: told({ at: '2027-01-14T12:00:09.000Z' }) }))).toContain('Mia Member told 6 people just now.')
    // one that went out by itself needs no such line
    const alone = box({ told: told({ by: null, byItself: true }), tell: tell({ emails: 0, members: 0 }) })
    expect(textOf(alone)).toContain('6 people were told 2 hours ago, by itself.')
    expect(alone).not.toContain('data-desk-by-itself')
  })

  test('emails that are on their way, that the mail server refuses, and that did not arrive; those can be sent once more', () => {
    const lines = (o: Partial<ThemeTold>) => deliveryWords(told(o)).map((line) => t(line.key, line.values))
    expect(lines({})).toEqual([])
    expect(lines({ waiting: 4 })).toEqual(['4 emails are on their way.'])
    expect(lines({ waiting: 3, retrying: 1 })).toEqual(['2 emails are on their way.', 'The mail server refused 1 email for now. It is tried again.'])
    expect(lines({ failed: 3, again: 1 })).toEqual(['3 emails could not be delivered.', '1 of them can be sent once more.'])
    expect(lines({ failed: 1, again: 1 })).toEqual(['1 email could not be delivered.', 'It can be sent once more.'])
    const markup = box({ told: told({ failed: 1, again: 1 }), tell: tell({ emails: 1, members: 0 }) })
    expect(textOf(markup)).toContain('1 more person can be told')
    expect(textOf(markup)).toContain('Send to 1 person')
  })

  test('it goes out by itself: when, and a button that keeps it back', () => {
    const markup = box({ tell: tell({ goesOutAt: '2027-01-14T12:08:00.000Z' }) })
    expect(textOf(markup)).toContain('It goes out by itself in 8 minutes.')
    expect(markup).toContain('data-desk-hold')
  })

  test('tickets are answered by a person, there; many more people come after the first thousand', () => {
    const markup = box({ tell: tell({ emails: 1_000, members: 0, more: 200, tickets: [{ item: { id: uuid('fb00', 7), key: 'FB-7' }, url: 'https://tickets.shop.test/browse/SHOP-7', title: `Empty ${SCRIPT}` }, { item: { id: uuid('fb00', 8), key: 'FB-8' }, url: 'https://tickets.shop.test/browse/SHOP-8', title: null }] }) })
    expect(textOf(markup)).toContain('2 people wrote through tickets. Answer them there:')
    expect(markup).toContain('href="https://tickets.shop.test/browse/SHOP-7" target="_blank" rel="noopener noreferrer nofollow"')
    expect(textOf(markup)).toContain('https://tickets.shop.test/browse/SHOP-8')
    expect(markup).not.toContain('<script>')
    expect(textOf(markup)).toContain('Send to 1,000 people')
    expect(textOf(markup)).toContain('200 more people come after them.')
  })

  test('who gets it stands there before it is sent, each with the report they wrote; more than five are folded', () => {
    const one = (n: number, o: Partial<ThemeTellPerson> = {}): ThemeTellPerson => ({ via: 'email', name: `Person ${n}`, email: `person${n}@out.test`, wroteAt: '2027-01-05T10:00:00.000Z', item: { id: uuid('fb00', n), key: `FB-${n}` }, ...o })
    const two = box({ tell: tell({ emails: 1, members: 1, people: [one(1, { name: `Ines ${SCRIPT}` }), one(2, { via: 'app', name: 'Mia Member', email: null })] }) })
    expect(two).toContain('data-desk-people="2"')
    expect(textOf(two)).toContain(`Ines ${SCRIPT} person1@out.test wrote on January 5: FB-1`)
    expect(textOf(two)).toContain('Mia Member In Nexgile wrote on January 5: FB-2')
    expect(two).toContain('href="/o/acme/specs/SHOP/feedback/FB-1"')
    expect(two).not.toContain('<script>')
    expect(two).not.toContain('Show who gets it')
    // without a name the address stands for them, once
    const nameless = textOf(box({ tell: tell({ emails: 1, members: 0, people: [one(1, { name: null })] }) }))
    expect(nameless.split('person1@out.test')).toHaveLength(2)
    expect(textOf(box({ tell: tell({ emails: 0, members: 1, people: [one(1, { via: 'app', name: null, email: null })] }) }))).toContain('Somebody without a name In Nexgile')
    const many = box({ tell: tell({ emails: 60, members: 0, people: Array.from({ length: 50 }, (_, n) => one(n + 1)) }) })
    expect(many).toContain('<details')
    expect(textOf(many)).toContain('Show who gets it')
    expect(textOf(many)).toContain('10 more people')
  })

  test('what the email adds below the words, in the words of the email; nothing where nobody gets an email', () => {
    const wrote = (o: Partial<ThemeTellPerson> = {}): ThemeTellPerson => ({ via: 'email', name: 'Ines Costa', email: 'ines@out.test', wroteAt: '2027-01-05T10:00:00.000Z', item: { id: uuid('fb00', 1), key: 'FB-1' }, ...o })
    const text = textOf(box({ tell: tell({ emails: 1, members: 0, people: [wrote()] }) }))
    expect(text).toContain('You get this one email because you wrote to Rain & Lamps on 5 January 2027 and agreed that they may write back. Your address is deleted 90 days after this email.')
    expect(text).toContain('Then a link: “Do not write to me again, and delete my address”.')
    expect(box({ tell: tell({ emails: 0, members: 1, people: [wrote({ via: 'app', email: null })] }) })).not.toContain('data-desk-email-adds')
  })

  test('nobody to tell, and messages that are switched off, each in one sentence', () => {
    const none = box({ tell: tell({ emails: 0, members: 0 }) })
    expect(textOf(none)).toContain('There is nobody to tell.')
    expect(none).not.toContain('data-desk-send')
    // somebody wrote, but left no address: that is the sentence then
    expect(box({ tell: tell({ emails: 0, members: 0, silent: 2 }) })).not.toContain('data-desk-nobody')
    expect(textOf(box({ tell: null }))).toContain('Messages to people who wrote are switched off for now.')
    expect(box({ tell: null }, {}, { status: 'archived' })).not.toContain('data-desk-tell-off')
  })

  test('a Viewer sees that it is live and how many were told, and nothing to press', () => {
    const before = box({ tell: null }, { canTriage: false })
    expect(textOf(before)).toContain('Live since January 12, with 4.12')
    expect(textOf(before)).toContain('Nobody who wrote was told yet.')
    const after = box({ told: told({ message: null, failed: 1, again: 1 }), tell: null }, { canTriage: false })
    expect(textOf(after)).toContain('Mia Member told 6 people 2 hours ago.')
    expect(textOf(after)).not.toContain('can be sent once more')
    for (const markup of [before, after]) expect(markup).not.toMatch(/<button|<input|<textarea|data-desk-tell-off|data-desk-by-itself|data-desk-sent/)
  })

  test('a refusal is said in the box, and every reason has its sentence', () => {
    const said = (code: string, details: unknown, status = 409) => {
      const problem = liveProblem(Object.assign(new Error(code), { code, status, details }))
      return en(problem.key, problem.values)
    }
    expect(said('conflict', { reason: 'told_already' })).toBe('Somebody sent the message while you were reading. Nobody was told twice.')
    expect(said('conflict', { reason: 'not_live' })).toBe('This is not live any more, so nobody was told.')
    expect(said('conflict', { reason: 'nobody' })).toBe('Nobody is left who can be told.')
    expect(said('conflict', { reason: 'theme_archived' })).toBe(en('specs.feedback.desk.errors.archived'))
    expect(said('feature_disabled', {}, 403)).toBe('Messages to people who wrote are switched off for now.')
    expect(said('limit_reached', { limit: 'lives_per_theme', max: 200 })).toBe('This theme was marked as live too many times.')
    expect(textOf(box({ tell: tell() }, { problem: { key: 'specs.feedback.desk.live.errors.toldAlready', conflict: true } }))).toContain('Nobody was told twice.')
  })
})

describe('the message before it is sent', () => {
  const words = (o: Partial<typeof DRAFT>) => Object.fromEntries(Object.entries(messageProblems({ ...DRAFT, ...o })).map(([field, problem]) => [field, t(problem.key, problem.values)]))

  test('the draft is fine; empty, too long, and with an address are said at the field', () => {
    expect(words({})).toEqual({})
    expect(words({ subject: '  ' })).toEqual({ subject: 'Write something here.' })
    expect(words({ subject: 'x'.repeat(121), words: '😀'.repeat(2_000) })).toEqual({ subject: 'Use at most 120 characters.' })
    expect(words({ words: '😀'.repeat(2_001) })).toEqual({ words: 'Use at most 2,000 characters.' })
    expect(words({ words: 'See shop.example/basket' })).toEqual({ words: 'Leave out web and email addresses. People who do not expect a link take it for a fraud.' })
    expect(words({ subject: 'help@shop.test' })).toHaveProperty('subject')
  })

  test('each way alone, and by whom', () => {
    expect(waysWords({ emails: 0, members: 1 }, t)).toBe('1 in Nexgile')
    expect(waysWords({ emails: 1_200, members: 0 }, t)).toBe('1,200 by email')
    const say = (o: Partial<ThemeTold>) => {
      const { key, values } = toldWords(told(o), 'yesterday')
      return t(key, values)
    }
    expect(say({ emails: 1, members: 0 })).toBe('Mia Member told 1 person yesterday.')
    expect(say({ by: null })).toBe('6 people were told yesterday.')
  })

  test('the page looks again by itself while something is under way', () => {
    expect(isUnderWay({ live: NOT_LIVE })).toBe(false)
    expect(isUnderWay({ live: { ...NOT_LIVE, told: told({ waiting: 1 }) } })).toBe(true)
    expect(isUnderWay({ live: { ...NOT_LIVE, told: told(), tell: tell() } })).toBe(false)
    expect(isUnderWay({ live: { ...NOT_LIVE, tell: tell({ goesOutAt: SINCE }) } })).toBe(true)
  })
})

describe('it came back', () => {
  const back = { since: SINCE, fixedIn: '4.12', at: '2027-01-14T08:00:00.000Z', version: '4.13', item: { id: uuid('fb00', 9), key: 'FB-9' } }

  test('the version of the fix stands beside the version of the new report, which leads to it', () => {
    const markup = render(<CameBackBox back={back} orgSlug="acme" projectKey="SHOP" now={NOW} />)
    expect(textOf(markup)).toMatch(/It came back.*The fix.*4\.12.*Live since January 12.*The new report.*4\.13.*January 14.*FB-9/s)
    expect(markup).toContain('href="/o/acme/specs/SHOP/feedback/FB-9"')
    expect(markup.indexOf('data-desk-back-fix')).toBeLessThan(markup.indexOf('data-desk-back-report'))
  })

  test('no version on either side, and a report that was deleted', () => {
    const markup = render(<CameBackBox back={{ ...back, fixedIn: null, version: null, item: null }} orgSlug="acme" projectKey="SHOP" now={NOW} />)
    expect(textOf(markup).match(/No version/g)).toHaveLength(2)
    expect(markup).not.toContain('<a ')
  })

  test('the history says why the question was asked again', () => {
    expect(returnedKey({ lookAgainOn: '2027-01-10', endedAt: '2027-01-10T00:03:00.000Z' })).toBe('specs.feedback.desk.history.returned')
    expect(returnedKey({ lookAgainOn: '2027-01-28', endedAt: '2027-01-14T08:00:00.000Z' })).toBe('specs.feedback.desk.history.cameBack')
    expect(returnedKey({ lookAgainOn: null, endedAt: '2027-01-14T08:00:00.000Z' })).toBe('specs.feedback.desk.history.cameBack')
  })
})

describe('the other places that say it', () => {
  test('Connected: everybody is told when it is live, and people who sort feedback say that it is; then since when, and how many were told', () => {
    const line = (live: Partial<ThemeLiveState>, onMark?: () => void, status: ThemeDetail['status'] = 'open') => render(<WhenLive theme={{ live: { ...NOT_LIVE, ...live }, status }} now={NOW} onMark={onMark} />)
    expect(textOf(line({}, noop))).toMatch(/Everybody who wrote can be told when it is live\.\s*Mark as live/)
    expect(line({})).not.toContain('<button')
    expect(line({}, undefined, 'archived')).toBe('')
    expect(textOf(line({ now: now(), told: told() }))).toMatch(/Live since January 12, with 4\.12\s*\. 6 people were told\./)
    expect(textOf(line({ now: now({ version: null }) }))).toMatch(/Live since January 12\s*\. Nobody was told yet\./)
  })

  test('the list: a theme stands at its end for a week after it became live, and says since when', () => {
    const list = [theme(1, { status: 'shipped', liveSince: SINCE, people: 9 }), theme(2, { status: 'shipped', liveSince: '2027-01-02T00:00:00.000Z', people: 9 }), theme(3, { people: 1 })]
    expect(growingThemes(list, NOW).map((x) => x.key)).toEqual(['THM-3', 'THM-1'])
    const chip = themeChip(list[0]!, NOW)
    expect([chip.tone, t(chip.words.key, chip.words.values)]).toEqual(['good', 'Live since January 12'])
    // it came back: the line says so until something new is planned for it, or it is put off
    const done = { kind: 'work_item' as const, key: 'SHOP-2', status: 'done' as const }
    const said = (o: Partial<Theme>) => en(themeChip(theme(1, { cameBack: true, ...o }), NOW).words.key, themeChip(theme(1, { cameBack: true, ...o }), NOW).words.values)
    expect([said({ cover: null }), said({ cover: done }), said({ cover: { ...done, status: 'in_progress' } }), said({ cover: { kind: 'requirement' } })]).toEqual(['Came back', 'Came back', 'In work, SHOP-2', 'Requirement exists'])
    expect(said({ cover: done, answered: { answer: 'not_now', lookAgainOn: '2027-01-28', decidedAt: SINCE } })).toContain('Not now')
  })

  test('Delete name and address: only for somebody outside of whom we know something', () => {
    const from = (submitter: unknown) => isForgettable(item(1, { submitter } as never))
    expect([from({ kind: 'external', name: 'Ada', email: null }), from({ kind: 'external', email: 'ada@shop.test' }), from({ kind: 'external', personId: 'customer-1' }), from({ kind: 'external', name: null, email: null }), from({ kind: 'member', userId: null, displayName: 'Mia', deleted: false })]).toEqual([true, true, false, false, false])
  })
})

describe('the days of Mark as live (#2536)', () => {
  const zone = process.env.TZ
  // "undefined" would be no zone, and the next file that changes it could not go back
  afterAll(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone })
  const daysIn = (timeZone: string, at: string) => {
    process.env.TZ = timeZone
    return markDays(Date.parse(at))
  }

  test('they are the person’s own: in the evening in America it is not tomorrow yet, and in the morning in Australia it is not yesterday', () => {
    expect(daysIn('America/Los_Angeles', '2027-01-16T01:30:00Z')).toEqual({ first: '2026-01-15', today: '2027-01-15' })
    expect(daysIn('Australia/Sydney', '2027-01-15T21:30:00Z')).toEqual({ first: '2026-01-16', today: '2027-01-16' })
    expect(daysIn('America/Los_Angeles', '2027-01-01T03:00:00Z').today).toBe('2026-12-31')
  })
})
