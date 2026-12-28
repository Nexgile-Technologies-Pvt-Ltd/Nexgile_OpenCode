/** The page Connect without React (BTN-3): the copied lines and text for each setting, what waits to be saved, typed addresses, "heard from", and refused calls. */
import { describe, expect, test } from 'bun:test'
import { FEEDBACK_SENDER_LIMITS, PLAIN_LOOK, type SenderLook } from '@nexgile/platform-client'
import { en } from '../../../__tests__/fixtures'
import {
  aboutTest, colorOf, draftAfter, exampleAttributes, heardFrom, HEARD_REFRESH_MS, hostOf, hoursLeft, isNothing, linesFor, NO_KEY, placeOfSearch, promptFor, RELEASE, sameLook, searchOfPlace, senderProblem,
  senderWith, testProblem, toSend, withAddress, withDraft, wordsOrNone, type Words,
} from '../model'
import { KEY, NOW, ORIGIN, refused, sender, SENDER_ID, sentTest } from './fixtures'

const said = (words: Words | null | undefined) => (words ? en(words.key, words.values) : null)
const t = (key: string, values?: Record<string, unknown>) => en(key, values)
const LOOK: SenderLook = { language: 'de', color: '#0f62fe', position: 'left', label: 'Sag es uns', heading: 'Was ist "passiert"?', picture: 'drawn', private: '.customer, #iban' }

describe('what stands in the address', () => {
  test('a reload, a copied link and a second tab show the same', () => {
    for (const place of [{ sender: null, open: null }, { sender: SENDER_ID, open: null }, { sender: null, open: 'form' as const }, { sender: SENDER_ID, open: 'settings' as const }]) expect(placeOfSearch(searchOfPlace(place))).toEqual(place)
    expect(searchOfPlace({ sender: null, open: null })).toBe('')
  })
  test('what is not ours is ignored', () => {
    expect(placeOfSearch('?sender=1%20or%201=1&open=everything')).toEqual({ sender: null, open: null })
    expect(placeOfSearch(`?sender=${SENDER_ID.toUpperCase()}`).sender).toBe(SENDER_ID)
  })
})

describe('the two lines', () => {
  test('have the newest version with its fingerprint, and the key', () => {
    const [script, element] = linesFor(ORIGIN, KEY, PLAIN_LOOK)
    expect(script).toContain(`src="${ORIGIN}/button/feedback-${RELEASE.version}.js" async crossorigin="anonymous"`)
    expect(script).toContain(`integrity="${RELEASE.files[`feedback-${RELEASE.version}.js`]}"></script>`)
    expect(element).toBe(`<nexgile-feedback form="${KEY}"></nexgile-feedback>`)
  })
  test('each setting stands in the second one alone, and a quotation mark ends nothing', () => {
    const plain = linesFor(ORIGIN, KEY, PLAIN_LOOK)
    for (const [name, value] of Object.entries(LOOK) as Array<[keyof SenderLook, string]>) {
      const [script, element] = linesFor(ORIGIN, KEY, { ...PLAIN_LOOK, [name]: value })
      expect(script).toBe(plain[0])
      expect(element).toBe(plain[1].replace('>', ` ${name}="${value.replaceAll('"', '&quot;')}">`))
    }
  })
  test('without a key, or for who may not see it, something stands there that is none', () => {
    expect(linesFor(ORIGIN, null, PLAIN_LOOK)[1]).toBe(`<nexgile-feedback form="${NO_KEY}"></nexgile-feedback>`)
  })
  test('the example gets the same settings', () => {
    expect(exampleAttributes(PLAIN_LOOK)).toEqual([])
    expect(new Map(exampleAttributes(LOOK))).toEqual(new Map(Object.entries(LOOK) as Array<[string, string]>))
    expect(sameLook(LOOK, { ...LOOK })).toBe(true)
    expect(sameLook(LOOK, { ...LOOK, color: null })).toBe(false)
  })
})

describe('the text for another agent', () => {
  test('has the lines of now, the addresses, the project, and is another one for each setting', () => {
    const text = promptFor(ORIGIN, 'Storefront', sender({ look: LOOK }))
    for (const part of [...linesFor(ORIGIN, KEY, LOOK), 'https://shop.example', 'Storefront']) for (const line of part.split('\n')) expect(text).toContain(line.trim())
    const plain = promptFor(ORIGIN, 'Storefront', sender())
    for (const [name, value] of Object.entries(LOOK)) expect(promptFor(ORIGIN, 'Storefront', sender({ look: { ...PLAIN_LOOK, [name]: value } }))).not.toBe(plain)
  })
})

describe('what is not saved yet', () => {
  test('stands over what the server has, field by field', () => {
    const draft = withDraft(withDraft({}, { look: { color: '#0f62fe' } }), { look: { label: 'Tell us' }, name: 'Shop' })
    expect(senderWith(sender({ look: { ...PLAIN_LOOK, position: 'left' } }), draft)).toMatchObject({ name: 'Shop', look: { color: '#0f62fe', label: 'Tell us', position: 'left' }, addresses: ['https://shop.example'] })
    const same = sender()
    expect(senderWith(same, undefined)).toBe(same)
  })
  test('after saving, only what was changed again meanwhile is left', () => {
    const sent = { name: 'Shop', enabled: false, addresses: ['https://a.example'], look: { color: '#111111', label: 'A' } }
    expect(isNothing(draftAfter(sent, sent))).toBe(true)
    expect(draftAfter({ ...sent, enabled: true, addresses: [], look: { color: '#222222', label: 'A' } }, sent)).toEqual({ enabled: true, addresses: [], look: { color: '#222222' } })
    // a setting that was taken away again is a change too
    expect(draftAfter({ look: { label: null } }, { look: { label: 'A' } })).toEqual({ look: { label: null } })
  })
  test('an empty name waits, and nothing else waits with it', () => {
    expect(toSend({ name: '  ', enabled: false })).toEqual({ enabled: false })
    expect(isNothing(toSend({ name: '' }))).toBe(true)
    expect(toSend({ name: ' Shop ' })).toEqual({ name: 'Shop' })
  })
  test('words of the button are one line, and nothing is its own words', () => {
    expect(wordsOrNone('  Tell\n us\t now\u0000 ')).toBe('Tell us now')
    expect(wordsOrNone(' \n ')).toBeNull()
  })
})

describe('an address that somebody types', () => {
  const added = (typed: string, there: string[] = []) => {
    const read = withAddress(there, typed)
    return 'problem' in read ? said(read.problem) : read.addresses
  }
  test('needs no https:// and no exact form', () => {
    expect(added('shop.example')).toEqual(['https://shop.example'])
    expect(added(' https://Shop.Example/basket?x=1#top ')).toEqual(['https://shop.example'])
    expect(added('localhost:3000')).toEqual(['http://localhost:3000'])
    expect(added('*.shop.example', ['https://shop.example'])).toEqual(['https://shop.example', 'https://*.shop.example'])
  })
  test('several at once, and one that is there already', () => {
    expect(added('shop.example, www.shop.example\nstaging.shop.example', ['https://shop.example'])).toEqual(['https://shop.example', 'https://www.shop.example', 'https://staging.shop.example'])
  })
  test('one that is none says why, and the list stays as it was', () => {
    expect(added('')).toBe('Type the address of your application.')
    expect(added('shop')).toBe('“shop” is not a web address. It looks like shop.example.')
    expect(added('http://shop.example')).toContain('has to begin with https://')
    expect(added('https://me:secret@shop.example')).toContain('has a name or a password in it')
    expect(added('*')).toMatch(/^“\*” /)
    const full = Array.from({ length: FEEDBACK_SENDER_LIMITS.addresses }, (_, i) => `https://s${i}.example`)
    expect(added('one-more.example', full)).toBe(`An application can have ${FEEDBACK_SENDER_LIMITS.addresses} addresses. Remove one first.`)
    expect(added('s1.example', full)).toEqual(full)
  })
  test('is said without https://', () => {
    expect(hostOf('https://shop.example')).toBe('shop.example')
    expect(hostOf('http://localhost:3000')).toBe('localhost:3000')
  })
})

test('a colour in the forms that people paste', () => {
  expect(['#0F62FE', '0f62fe', ' #06f '].map(colorOf)).toEqual(['#0f62fe', '#0f62fe', '#0066ff'])
  expect(['', 'blue', '#12345', 'rgb(0,0,0)', '#0f62fe;x'].map(colorOf)).toEqual([null, null, null, null, null])
})

describe('heard from', () => {
  const heard = (o: Parameters<typeof sender>[0], now = NOW) => {
    const answer = heardFrom(sender(o), now, 'en', 'just now')
    return answer && [said(answer.words), answer.isDevelopment]
  }
  test('the first message, the last one, a server that signs, and an address that was not kept', () => {
    const at = '2027-01-14T11:58:00.000Z'
    expect(heard({})).toBeNull()
    expect(heard({ firstHeardAt: at, lastHeardAt: at, lastHeardFrom: 'https://shop.example' })).toEqual(['First message 2 minutes ago, from shop.example', false])
    expect(heard({ firstHeardAt: '2027-01-10T11:58:00.000Z', lastHeardAt: at, lastHeardFrom: 'https://shop.example' })).toEqual(['Last message 2 minutes ago, from shop.example', false])
    expect(heard({ firstHeardAt: at, lastHeardAt: at, lastHeardFrom: 'signed' })).toEqual(['First message 2 minutes ago, from your server', false])
    expect(heard({ firstHeardAt: null, lastHeardAt: at, lastHeardFrom: null })).toEqual(['Last message 2 minutes ago', false])
  })
  test('a message of this moment', () => {
    const at = '2027-01-14T11:59:40.000Z'
    expect(heard({ firstHeardAt: at, lastHeardAt: at, lastHeardFrom: 'https://shop.example' })).toEqual(['First message just now, from shop.example', false])
  })
  test("one of somebody's own machine is marked", () => {
    const at = '2027-01-14T11:59:00.000Z'
    expect(heard({ firstHeardAt: at, lastHeardAt: at, lastHeardFrom: 'http://localhost:3000' })).toEqual(['First message 1 minute ago, from localhost:3000', true])
  })
  test('is asked for often enough: right within 10 seconds, also when an answer takes three', () => {
    expect(HEARD_REFRESH_MS + 3_000).toBeLessThan(10_000)
  })
})

describe('a test message', () => {
  test('says when it goes', () => {
    expect(said(hoursLeft(sentTest(), NOW))).toBe('deleted in 23 hours')
    expect(said(hoursLeft(sentTest({ goesAt: '2027-01-14T12:01:00.000Z' }), NOW))).toBe('deleted in 1 hour')
  })
  test('says the page without its host, the device, the version and how many errors', () => {
    expect(aboutTest(sentTest({ metadata: { page: 'https://shop.example/basket', device: 'Safari 18 on iPhone', version: '4.12' }, errors: [{ message: 'x', place: null }] }), t)).toEqual(['page /basket', 'Safari 18 on iPhone', 'version 4.12', '1 error'])
    expect(aboutTest(sentTest(), t)).toEqual([])
  })
})

describe('a refused call', () => {
  const words = (code: Parameters<typeof refused>[0], details?: unknown) => said(senderProblem(refused(code, details)))
  test('says what to do in the words of the page', () => {
    expect(words('name_taken')).toBe('This project has an application with this name already.')
    expect(words('limit_reached')).toBe(`A project can have ${FEEDBACK_SENDER_LIMITS.perProject} applications. Remove one that you do not use.`)
    expect(words('stale')).toContain('Somebody else changed this meanwhile.')
    expect(words('not_found')).toBe('This application was removed meanwhile.')
    expect(senderProblem(refused('not_found')).gone).toBe(true)
    // no answer at all: the sentence of every page
    expect(en(senderProblem(new TypeError('Failed to fetch')).key)).not.toContain('specs.')
  })
  test('a test that was not taken', () => {
    expect(said(testProblem(refused('not_found')))).toContain('The test was not taken')
    expect(said(testProblem(refused('rate_limited')))).toBe('Those were many messages in a short time. Try again in an hour.')
  })
})
