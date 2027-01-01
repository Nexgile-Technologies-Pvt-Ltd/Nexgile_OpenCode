/**
 * KNW-6: the meetings that arrive by themselves on the page, through their rules (`model.ts`) and their pieces with the real English strings:
 * why nothing comes from a place and what can be done there, what a choice says, what the form sends and what it misses, who from outside was
 * in a meeting, what became of one, the line where Knowledge begins, and each refusal in words. That a press is sent once and what a slow
 * answer shows is tested in the browser (`e2e/specs/specs-arriving-meetings.e2e.ts`).
 */
import { describe, expect, test } from 'bun:test'
import {
  ARRIVING_MEETING_LIMITS as L, ARRIVING_MEETING_REFUSALS, ARRIVING_MEETING_STATES, ARRIVING_PLACE_PROBLEMS, KNOWLEDGE_CONNECTION_STATES, MEETING_CONNECTION_KINDS, MeetingChoiceBody, PlatformApiError, SYSTEM_SIGN_IN_STATES,
  type ArrivingMeeting, type ArrivingMeetingPlace, type ArrivingMeetings, type KnowledgeFile, type MeetingChoice,
} from '@nexgile/platform-client'
import { formatList } from '../../../../format'
import { en, render, textOf } from '../../../__tests__/fixtures'
import { ForWhom } from '../ChooseMeetingsDialog'
import {
  arrivalsProblem, canChoose, canDisconnect, canSignIn, choiceBody, choiceName, choiceSaid, entryWords, isMoving, isOutside, meetingSaid, outsideWords, placeTrouble, wordsOf,
  type ChoiceForm, type Words,
} from '../model'
import { SystemSignInNotes } from '../../../../system-sign-in/SystemSignInParts'
import { FileMeeting } from '../FileMeeting'
import { WaitingMeeting } from '../WaitingMeeting'

const ID = '00000000-0000-4000-8000-00000000a001'
const say = (words: Words | string | null): string | null => (words === null || typeof words === 'string' ? words : en(words.key, words.values))
const place = (over: Partial<ArrivingMeetingPlace> = {}): ArrivingMeetingPlace => ({ id: ID, name: 'Zoom', kind: 'zoom_meetings', state: 'ok', signIn: 'done', lookedAt: null, choices: 0, files: 0, ...over })
const choice = (over: Partial<MeetingChoice> = {}): MeetingChoice => ({ id: ID, connectionId: ID, kind: 'series', name: 'Weekly', isPrivate: false, everyoneKnowsAt: '2026-12-12T09:00:00.000Z', outsideKnowAt: null, meetings: 0, createdAt: '2026-12-12T09:00:00.000Z', ...over })
const meeting = (over: Partial<ArrivingMeeting> = {}): ArrivingMeeting => ({
  id: ID, connectionId: ID, name: 'Kick-off, customer service', series: null, startedAt: '2026-12-12T09:00:00.000Z', endedAt: '2026-12-12T10:00:00.000Z', state: 'asked', reason: null, isPrivate: false, outside: { count: 0, names: [] }, fileId: null, ...over,
})
const all = (over: Partial<ArrivingMeetings> = {}): ArrivingMeetings => ({ enabled: true, places: [], choices: [], waiting: [], recent: [], mayAdd: true, mayKeep: true, mayConnect: false, ...over })

describe('a place', () => {
  test('says first what keeps every meeting away, and then what the reader can do; nothing while it works', () => {
    const said = (over: Partial<ArrivingMeetingPlace>) => { const key = placeTrouble(place(over)); return key === null ? null : en(key) }
    expect(said({})).toBeNull()
    expect(said({ signIn: 'needed' })).toBe('Sign in with your own account, and choose which of your meetings come here.')
    expect(said({ signIn: 'ended' })).toBe('Your sign-in there has ended, so nothing comes. Sign in again: what ended in the last 14 days comes then.')
    for (const signIn of SYSTEM_SIGN_IN_STATES) {
      expect(said({ signIn, state: 'paused' })).toBe('It is paused, so nothing comes. What ended in the last 14 days comes once it goes on.')
      expect(said({ signIn, state: 'expired' })).toBe('The access to it has ended, so nothing comes. It gets a new one in Settings, Connections.')
    }
    expect(said({ state: 'failing' })).toBe('It did not answer the last time. It is asked again by itself.')
    // the days in the sentences are those of the server
    expect(L.lookBackDays).toBe(14)
  })

  test('nobody signs in or chooses while it is paused or the switch is off, and everything can always be ended', () => {
    for (const state of KNOWLEDGE_CONNECTION_STATES) {
      const open = state !== 'paused'
      expect([state, canSignIn(place({ state, signIn: 'needed' }), true), canSignIn(place({ state, signIn: 'ended' }), true), canSignIn(place({ state }), true)]).toEqual([state, open, open, false])
      expect([state, canChoose(place({ state }), true), canChoose(place({ state, signIn: 'needed' }), true), canChoose(place({ state, signIn: 'ended' }), true)]).toEqual([state, open, false, false])
      expect([canSignIn(place({ state, signIn: 'needed' }), false), canChoose(place({ state }), false)]).toEqual([false, false])
      expect([canDisconnect(place({ state })), canDisconnect(place({ state, signIn: 'ended' })), canDisconnect(place({ state, signIn: 'needed', choices: 1 })), canDisconnect(place({ state, signIn: 'needed' }))]).toEqual([true, true, true, false])
    }
  })
})

// the ways of failing themselves are played in apps/platform-api (arriving-meetings-failing.integration.ts)
describe('SWI-3: a place that says no', () => {
  const said = (over: Partial<ArrivingMeetingPlace>) => en(placeTrouble(place(over))!, { place: 'Zoom' })
  test('each reason has a sentence of its own that says what to do, or that nothing has to be done', () => {
    const sentences = Object.fromEntries(ARRIVING_PLACE_PROBLEMS.map((problem) => [problem, said({ problem })]))
    expect(new Set(Object.values(sentences)).size).toBe(ARRIVING_PLACE_PROBLEMS.length)
    expect(sentences).toMatchObject({
      unreachable: expect.stringContaining('asked again by itself'),
      too_many_requests: expect.stringContaining('asked again by itself'),
      rights_missing: expect.stringContaining('Sign in again, and allow everything'),
      policy_blocked: expect.stringContaining('Whoever looks after Zoom in your company can allow it'),
      api_disabled: expect.stringContaining('finds in the guide which two to turn on'),
      account_lacks: expect.stringContaining('Sign in with your account at work'),
      app_refused: expect.stringContaining('enters a new secret in Settings, Connections'),
    })
    // the sign-in goes first: nothing is known of a place where the reader is not signed in
    expect(said({ signIn: 'ended', problem: 'unreachable' })).toContain('Sign in again')
    expect(said({ state: 'paused', problem: 'rights_missing' })).toContain('It is paused')
  })
  test('the button to sign in stands beside the reasons that it mends, and beside no other', () => {
    const mends = ARRIVING_PLACE_PROBLEMS.filter((problem) => canSignIn(place({ problem }), true))
    expect(mends).toEqual(['rights_missing', 'account_lacks'])
    for (const problem of mends) expect([canSignIn(place({ problem, state: 'paused' }), true), canSignIn(place({ problem }), false)]).toEqual([false, false])
  })
  test('how a sign-in ended is said in the words of the page, and in the usual ones where it has none', () => {
    const notes = (result: 'ok' | 'denied' | 'error') => textOf(render(<SystemSignInNotes said={{ at: 'ended', result }} onStartOver={() => undefined} endings={{ denied: en('specs.knowledge.arrivals.place.denied', { place: 'Microsoft Teams' }), error: en('specs.knowledge.arrivals.place.signInFailed', { place: 'Zoom' }) }} />))
    expect(notes('denied')).toBe('Microsoft Teams did not let Nexgile in. Sign in again and allow everything that is asked for there: without it no meeting can come. If it says that an administrator has to agree first, ask yours.')
    expect(notes('error')).toContain('tell whoever connected Zoom here')
    expect(notes('ok')).toBe('You are signed in there. Nexgile can now look there for you.')
  })
  test('what keeps one meeting away says who can mend it', () => {
    const why = (reason: ArrivingMeeting['reason']) => say(meetingSaid(meeting({ state: 'refused', reason })))
    expect(why('not_allowed_there')).toContain('Once its administrator allows it, this one comes by itself')
    expect(why('closed_there')).toContain('Ask whoever held the meeting to let you')
    expect(why('unreadable')).toContain('It is tried again for two weeks')
    expect(why('gone')).toMatch(/deleted/i)
  })
})

describe('a choice', () => {
  test('is called by its series, its words, or the question; and says whose word it was, and when', () => {
    expect(say(choiceName(choice()))).toBe('Weekly')
    expect(say(choiceName(choice({ kind: 'words', name: 'shop' })))).toBe('Meetings with “shop” in their name')
    expect(say(choiceName(choice({ kind: 'ask', name: null })))).toBe('Ask me after each meeting')
    expect(say(choiceSaid(choice()))).toBe('You said on Dec 12, 2026 that everybody in them knows.')
    expect(say(choiceSaid(choice({ outsideKnowAt: '2026-12-14T09:00:00.000Z' })))).toBe('You said on Dec 12, 2026 that everybody in them knows, also people from outside.')
    expect(say(choiceSaid(choice({ kind: 'ask', name: null, everyoneKnowsAt: null })))).toBe('Nothing comes without your yes to that meeting.')
  })

  const form = (over: Partial<ChoiceForm> = {}): ChoiceForm => ({ connectionId: ID, kind: null, series: null, words: '', isPrivate: false, everyoneKnows: false, outsideKnow: false, ...over })
  const missing = (over: Partial<ChoiceForm>) => Object.fromEntries(Object.entries(choiceBody(form(over)).missing ?? {}).map(([field, words]) => [field, say(words)]))
  test('nothing is sent without the word that everybody knows, and what is missing is named', () => {
    expect(missing({})).toEqual({ kind: 'Choose one of the three.', everyoneKnows: 'Tick this first. Nothing comes without it.' })
    expect(missing({ kind: 'series' })).toEqual({ series: 'Choose a series.', everyoneKnows: 'Tick this first. Nothing comes without it.' })
    expect(missing({ kind: 'series', series: 's', everyoneKnows: false, outsideKnow: true })).toEqual({ everyoneKnows: 'Tick this first. Nothing comes without it.' })
    for (const words of ['', ' ', 'a', ' a  ', 'x'.repeat(101)]) expect([words, missing({ kind: 'words', words, everyoneKnows: true })]).toEqual([words, { words: 'Enter 2 to 100 characters.' }])
  })
  test('what is sent is what the contract takes, for the project or for the reader alone', () => {
    const sent = (over: Partial<ChoiceForm>) => { const { body } = choiceBody(form(over)); expect(MeetingChoiceBody.safeParse(body).success).toBe(true); return body }
    expect(sent({ kind: 'series', series: 'weekly-1', words: 'left over', everyoneKnows: true })).toEqual({ kind: 'series', connectionId: ID, series: 'weekly-1', isPrivate: false, everyoneKnows: true, outsideKnow: false })
    expect(sent({ kind: 'words', series: 'left over', words: '  Shop \n meeting ', everyoneKnows: true, outsideKnow: true, isPrivate: true })).toEqual({ kind: 'words', connectionId: ID, words: 'Shop meeting', isPrivate: true, everyoneKnows: true, outsideKnow: true })
    // the question is asked at each meeting, so nothing is said beforehand
    expect(sent({ kind: 'ask', series: 'left over', words: 'x', everyoneKnows: true, outsideKnow: true })).toEqual({ kind: 'ask', connectionId: ID, isPrivate: false })
    expect(sent({ kind: 'words', words: 'x'.repeat(100), everyoneKnows: true })).toMatchObject({ words: 'x'.repeat(100) })
    expect(wordsOf(' Gespräch  mit   Größe ')).toBe('Gespräch mit Größe')
  })

  test('who may not add files to the project keeps what comes for themselves', () => {
    const whom = (mayAdd: boolean) => render(<ForWhom isPrivate mayAdd={mayAdd} busy={false} onPick={() => undefined} />)
    expect(textOf(whom(false))).toBe('You can’t add files to this project, so this comes for you alone.')
    expect(whom(false)).not.toContain('type="radio"')
    expect([...whom(true).matchAll(/data-choice="for:(\w+)"/g)].map(([, value]) => value)).toEqual(['project', 'me'])
  })
})

describe('a meeting', () => {
  test('who from outside was in it: by name, with how many more, by number alone, or that nobody can tell', () => {
    const who = (outside: ArrivingMeeting['outside']) => say(outsideWords({ outside }, 'Zoom', formatList))
    expect(who({ count: 0, names: [] })).toBeNull()
    expect(who({ count: 1, names: ['Ana Example'] })).toBe('From outside: Ana Example')
    expect(who({ count: 2, names: ['Ana Example', 'Ben Example'] })).toBe('From outside: Ana Example and Ben Example')
    expect(who({ count: 1210, names: ['Ana Example', 'Ben Example'] })).toBe('From outside: Ana Example, Ben Example and 1,208 more')
    expect(who({ count: 1, names: [] })).toBe('1 person from outside was in it.')
    expect(who({ count: 3, names: [] })).toBe('3 people from outside were in it.')
    expect(who(null)).toBe('Zoom does not say who was there, so somebody from outside may have been in it.')
    expect([null, { count: 1, names: [] }, { count: 0, names: [] }].map((outside) => isOutside({ outside }))).toEqual([true, true, false])
  })

  test('what became of it, each state and each reason with words of its own', () => {
    expect(say(meetingSaid(meeting({ state: 'taken' })))).toBe('On its way')
    expect(say(meetingSaid(meeting({ state: 'taken', fileId: ID })))).toBe('Here')
    expect(say(meetingSaid(meeting({ state: 'left' })))).toBe('You left it out')
    expect(say(meetingSaid(meeting({ state: 'none' })))).toBe('There was no transcript. Somebody has to turn it on in the meeting.')
    expect(say(meetingSaid(meeting({ state: 'waiting' })))).toBe('Waits for its transcript')
    for (const state of ARRIVING_MEETING_STATES) expect(say(meetingSaid(meeting({ state })))).toMatch(/^[A-Z]/)
    const refused = ARRIVING_MEETING_REFUSALS.map((reason) => say(meetingSaid(meeting({ state: 'refused', reason }))))
    expect(new Set(refused).size).toBe(ARRIVING_MEETING_REFUSALS.length)
    expect(refused).toContain('50 meetings came that day, and no more come by themselves')
    for (const reason of ['from_a_later_version', null, 'constructor']) expect(say(meetingSaid(meeting({ state: 'refused', reason })))).toBe('It could not be taken')
  })

  const waits = (over: Partial<ArrivingMeeting>, more: { mayAdd?: boolean; isOn?: boolean } = {}) => render(<WaitingMeeting meeting={meeting(over)} place="Zoom" mayAdd isOn onAnswer={async () => undefined} {...more} />)
  test('that waits asks for the word that everybody knows, of people from outside too, and names the meeting at each button', () => {
    expect(textOf(waits({}))).toContain('Everybody in this meeting knows that what was said is kept here.')
    const outside = textOf(waits({ state: 'outside', outside: { count: 1, names: ['Ana Example'] } }))
    for (const part of ['From outside: Ana Example', 'Everybody in this meeting knows that what was said is kept here, also the people from outside.']) expect(outside).toContain(part)
    expect(textOf(waits({ outside: null }))).toContain('also the people from outside')
    for (const label of ['Let it come: “Kick-off, customer service”', 'Leave it out: “Kick-off, customer service”']) expect(waits({})).toContain(`aria-label="${label}"`)
    // nothing is ticked beforehand, except whose it is where the choice said so
    expect(waits({})).not.toContain('checked=""')
    expect(waits({ isPrivate: true })).toMatch(/data-arrivals-private[^>]*checked=""/)
  })
  test('for the reader alone where they may not add files; only to be left out while the switch is off', () => {
    const viewer = waits({}, { mayAdd: false })
    expect(viewer).not.toContain('data-arrivals-private')
    expect(textOf(viewer)).toContain('so this comes for you alone')
    const off = waits({}, { isOn: false })
    expect(off).not.toContain('data-arrivals-take')
    expect(off).not.toContain('type="checkbox"')
    expect(off).toContain('data-arrivals-leave')
  })
  test('its name is text, whatever it holds', () => {
    const html = waits({ name: '<img src=x onerror=alert(1)>', outside: { count: 1, names: ['<b>Ana</b>'] } })
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<b>Ana')
  })
})

describe('all of it', () => {
  test('the line where Knowledge begins says what matters most', () => {
    const says = (over: Partial<ArrivingMeetings>) => say(entryWords(all(over)))
    expect(says({ mayConnect: true })).toBe('Connect Microsoft Teams, Zoom or Google Meet, and what was said comes here by itself')
    expect(says({ places: [place({ signIn: 'needed' })] })).toBe('Choose which of your meetings come here by themselves')
    expect(says({ places: [place()], choices: [choice(), choice({ kind: 'ask' })] })).toBe('2 chosen')
    expect(says({ places: [place({ signIn: 'ended' })], choices: [choice()] })).toBe('Your sign-in has ended, so nothing comes')
    expect(says({ places: [place({ signIn: 'ended' })], choices: [choice()], waiting: [meeting()] })).toBe('1 meeting waits for you')
    expect(says({ waiting: [meeting(), meeting()] })).toBe('2 meetings wait for you')
  })

  test('looks again soon only while something is on its way', () => {
    expect([{ state: 'waiting' }, { state: 'taken' }, { state: 'taken', fileId: ID }, { state: 'none' }, { state: 'left' }, { state: 'refused' }].map((one) => isMoving({ recent: [meeting(one as Partial<ArrivingMeeting>)] }))).toEqual([true, true, false, false, false, false])
  })

  test('each refusal has a sentence', () => {
    const refused = (code: string, details?: unknown, status = 409) => { const p = arrivalsProblem(new PlatformApiError({ status, code: code as PlatformApiError['code'], message: 'x', ...(details === undefined ? {} : { details }) })); return en(p.key, p.values) }
    expect(refused('conflict', { reason: 'sign_in_needed' })).toBe('Sign in there first.')
    expect(refused('conflict', { reason: 'sign_in_ended' })).toBe('Your sign-in there has ended. Sign in again, and then choose.')
    expect(refused('conflict', { reason: 'connection_failed', problem: 'unreachable' })).toBe('The place did not answer. Try again in a minute.')
    expect(refused('conflict', { reason: 'connection_paused' })).toBe('It is paused, so nothing comes. What ended in the last 14 days comes once it goes on.')
    expect(refused('conflict', { reason: 'outside_must_know' })).toBe('Somebody from outside was in this meeting. They have to know it, too.')
    expect(refused('validation_failed', [{ path: 'series', message: 'x', reason: 'no_such_series' }], 400)).toBe('This series is not there any more. Choose another one.')
    expect(refused('limit_reached', { limit: 'meetingChoices', max: 30 })).toBe('You have chosen 30 in this project, and more can’t be. Stop one that you no longer need.')
    expect(arrivalsProblem(new PlatformApiError({ status: 503, code: 'unavailable', message: 'x' })).retryable).toBe(true)
  })
})

describe('a file that came of a meeting', () => {
  const stood = (over: Partial<NonNullable<KnowledgeFile['meeting']>> = {}) =>
    textOf(render(<FileMeeting locale="en" person={(id) => (id === null ? 'a person who is gone' : 'Olivia Owner')} file={{ meeting: { kind: 'zoom_meetings', startedAt: '2026-12-12T09:00:00.000Z', endedAt: '2026-12-12T10:00:00.000Z', agreedBy: ID, agreedAt: '2026-12-10T08:00:00.000Z', outsideKnew: false, ...over } }} />))

  test('says from where it came, when the meeting was, and whose word it was that everybody knows', () => {
    expect(stood()).toMatch(/^Came by itself from a meeting in Zoom \(Dec 12, 2026, .+\)\. Olivia Owner said that everybody in it knows \(Dec 10, 2026, .+\)\.$/)
    expect(stood({ outsideKnew: true })).toContain('Olivia Owner said that everybody in it knows, also the people from outside (')
    expect(stood({ agreedBy: null })).toContain('a person who is gone said that')
    expect(MEETING_CONNECTION_KINDS.map((kind) => /in (.+?) \(/.exec(stood({ kind }))?.[1])).toEqual(['Microsoft Teams', 'Zoom', 'Google Meet'])
  })

  test('nothing stands at any other file', () => {
    expect(render(<FileMeeting locale="en" person={() => ''} file={{}} />)).toBe('')
  })
})
