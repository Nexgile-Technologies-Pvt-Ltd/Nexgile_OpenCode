/**
 * What somebody typed into a form of Studio and did not send (#1568), without a page: whose it is, when it goes, and what a browser that
 * refuses does. In a browser: apps/web/e2e/studio/unsent.e2e.ts.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { clearWorkspaceDataFromBrowser, STUDIO_UNSENT_PREFIX } from '../../security/clear-browser-data'
import { sessionStore } from '../../shell/session'
import { forgetRefused } from '../../shell/steady-storage'
import { keepUnsentDocuments, keepUnsentText, unsentDocuments, unsentText } from '../assistant/unsent'
import { mayStay } from '../release/KeyPage'
import { isKeptInput, isToKeep } from '../try/input'
import { isGroup, isKeptUnsent, isText, isTyped, keepUnsent, unsentOf, unsentTextOf, useUnsentFields, useUnsentForm, useUnsentText } from '../unsent'

const kept = new Map<string, string>()
let room = Number.POSITIVE_INFINITY
const storage = {
  get length() { return kept.size },
  key: (index: number) => [...kept.keys()][index] ?? null,
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: (key: string, value: string) => {
    if (value.length > room) throw new DOMException('full', 'QuotaExceededError')
    kept.set(key, value)
  },
  removeItem: (key: string) => void kept.delete(key),
  clear: () => kept.clear(),
}
const before = Object.getOwnPropertyDescriptor(globalThis, 'window')
let session: ReturnType<typeof spyOn<typeof sessionStore, 'snapshot'>>
const signIn = (id: string) => session.mockReturnValue({ state: 'signed-in', session: { user: { id } } } as never)
beforeEach(() => {
  kept.clear()
  forgetRefused()
  room = Number.POSITIVE_INFINITY
  session = spyOn(sessionStore, 'snapshot')
  signIn('olivia')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { sessionStorage: storage } })
})
afterEach(() => {
  session.mockRestore()
  if (before) Object.defineProperty(globalThis, 'window', before)
  else delete (globalThis as { window?: unknown }).window
})

describe('unsent words', () => {
  test('are there again for the person who wrote them, and for nobody else', () => {
    keepUnsent('map.p.rule/limit', { note: 'Because of the audit' })
    expect(unsentOf('map.p.rule/limit', isGroup)).toEqual({ note: 'Because of the audit' })
    expect(unsentOf('map.p.rule/other', isGroup)).toBeNull()
    signIn('adam')
    expect(unsentOf('map.p.rule/limit', isGroup)).toBeNull()
    keepUnsent('map.p.rule/limit', { note: 'Mine' })
    signIn('olivia')
    expect(unsentOf('map.p.rule/limit', isGroup)).toEqual({ note: 'Because of the audit' })
    keepUnsent('map.p.rule/limit', null)
    expect(unsentOf('map.p.rule/limit', isGroup)).toBeNull()
    signIn('adam')
    expect(unsentOf('map.p.rule/limit', isGroup)).toEqual({ note: 'Mine' })
  })

  test('in a form that this page does not know are left alone', () => {
    keepUnsent('a', { note: 1 })
    expect(unsentOf('a', isText)).toBeNull()
    expect(unsentOf('a', isTyped)).toBeNull()
    kept.set(`${STUDIO_UNSENT_PREFIX}olivia.a`, '{"half')
    expect(unsentOf('a', isGroup)).toBeNull()
    expect([null, [], 'text', 1].some(isGroup)).toBe(false)
  })

  test('that find no room stay as long as the page is open, and after a reload older ones do not come back in their place', () => {
    expect(isKeptUnsent('a', 'first')).toBe(true)
    room = 10
    expect(isKeptUnsent('a', 'much longer than what there is room for')).toBe(false)
    expect(unsentOf('a', isText)).toBe('much longer than what there is room for')
    expect([...kept.keys()]).toEqual([])
    expect(isKeptUnsent('a', 'short')).toBe(true)
    expect(unsentOf('a', isText)).toBe('short')
  })

  test('stay as long as the page is open where the company allows no storage, and go with the person', async () => {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { get sessionStorage() { throw new DOMException('denied', 'SecurityError') } } })
    expect(isKeptUnsent('a', 'x')).toBe(false)
    expect(unsentOf('a', isText)).toBe('x')
    expect(isKeptUnsent('a', null)).toBe(true)
    expect(unsentOf('a', isText)).toBeNull()
    keepUnsent('a', 'y')
    await clearWorkspaceDataFromBrowser({ local: null, session: null, caches: null, drafts: null })
    expect(unsentOf('a', isText)).toBeNull()
  })

  test('stay when the session ended by itself, and go when the person signs out', async () => {
    keepUnsentText('p', null, 'Raise the limit')
    keepUnsentDocuments('p', null, [{ id: 'd', name: 'rules.pdf' } as never])
    kept.set('something-else', '1')
    await clearWorkspaceDataFromBrowser({ local: null, session: storage, caches: null, drafts: null, keepsUnsent: true })
    expect([unsentText('p', null), unsentDocuments('p', null).length, kept.has('something-else')]).toEqual(['Raise the limit', 1, false])
    await clearWorkspaceDataFromBrowser({ local: null, session: storage, caches: null, drafts: null })
    expect(kept.size).toBe(0)
  })
})

describe('the fields of one form (#2040)', () => {
  type Form = ReturnType<typeof useUnsentFields<'name' | 'about'>>
  /** The form as somebody finds it who opens it. */
  const open = (was: { name: string; about: string }, isKept = true): Form => {
    let form: Form | null = null
    const Opened = () => {
      form = useUnsentFields('rules.topic.acme.Legal', was, isKept)
      return null
    }
    renderToStaticMarkup(createElement(Opened))
    return form!
  }
  const WAS = { name: 'Legal', about: 'Advice about a lawsuit.' }

  test('are there again, each with what was typed, until they are sent or taken back', () => {
    open(WAS).type('about', 'What a contract means.')
    expect(open(WAS).fields).toEqual({ name: 'Legal', about: 'What a contract means.' })
    expect(open(WAS).first).toEqual(WAS)
    const again = open(WAS)
    again.type('name', 'Law')
    again.type('about', WAS.about)
    expect(open(WAS).fields).toEqual({ name: 'Law', about: WAS.about })
    open(WAS).forget()
    expect([open(WAS).fields, kept.size]).toEqual([WAS, 0])
  })

  test('typed and taken back by hand, nothing is kept', () => {
    const form = open(WAS)
    form.type('name', 'Law')
    expect(kept.size).toBe(1)
    form.type('name', 'Legal')
    expect(kept.size).toBe(0)
  })

  test('do not come back over what somebody else wrote meanwhile', () => {
    open(WAS).type('about', 'What a contract means.')
    const theirs = { ...WAS, about: 'Olivia wrote this.' }
    expect(open(theirs).fields).toEqual(theirs)
    open(WAS).type('about', 'What a contract means.')
    expect(open({ ...WAS, name: 'Law' }).fields).toEqual({ ...WAS, name: 'Law' })
  })

  test('of what not everybody may read are neither kept nor read, and what another page left there is no form', () => {
    open(WAS, false).type('about', 'Falkenhorst')
    expect(kept.size).toBe(0)
    open(WAS).type('about', 'Falkenhorst')
    expect(open(WAS, false).fields).toEqual(WAS)
    for (const other of ['text', { was: WAS }, { was: WAS, is: { name: 1 } }]) {
      keepUnsent('rules.topic.acme.Legal', other)
      expect(open(WAS).fields).toEqual(WAS)
    }
  })
})

describe('one text (#2215)', () => {
  const open = (was?: string) => {
    let text: ReturnType<typeof useUnsentText> | null = null
    const Opened = () => {
      text = useUnsentText('unit.name.u-1', was)
      return null
    }
    renderToStaticMarkup(createElement(Opened))
    return text!
  }

  test('of an empty field is there again until it is sent or taken back', () => {
    open()[1]('Because of the audit')
    expect([open()[0], unsentTextOf('unit.name.u-1')]).toEqual(['Because of the audit', 'Because of the audit'])
    open()[1]('')
    expect([open()[0], kept.size]).toEqual(['', 0])
  })

  test('that changes another one comes back only as long as that one is the same', () => {
    open('Europe')[1]('Europe and Africa')
    expect(open('Europe')[0]).toBe('Europe and Africa')
    expect(open('EMEA')[0], 'somebody else has given it another name').toBe('EMEA')
    expect(unsentTextOf('unit.name.u-1', 'EMEA')).toBeNull()
    open('Europe')[1]('Europe')
    expect(kept.size).toBe(0)
  })

  test('that an older version of the page kept is still there', () => {
    keepUnsent('unit.name.u-1', 'Europe and Africa')
    expect(open('Europe')[0]).toBe('Europe and Africa')
  })
})

describe('what is never kept', () => {
  test('a key that may be a private one', () => {
    expect(mayStay('-----BEGIN PUBLIC KEY-----\nMCow\n-----END PUBLIC KEY-----')).toBe(true)
    for (const text of ['-----BEGIN PRIVATE KEY-----\nMC4C', '-----BEGIN PUBLIC KEY-----\nx\n-----BEGIN PRIVATE KEY-----', 'MC4CAQAwBQYDK2VwBCIEIA', '']) expect(mayStay(text), text).toBe(false) // gitleaks:allow: a test value, not a secret (OPS-05)
  })
  test('a file of several megabytes', () => {
    expect(isToKeep({ as: 'file', name: 'x.json', bytes: 5_000_000, value: {} })).toBe(false)
    expect([{ as: 'fields', typed: { a: '1' } }, { as: 'json', text: '{}' }].every(isKeptInput)).toBe(true)
    expect([{ as: 'fields', typed: { a: 1 } }, { as: 'json' }, { as: 'file', value: {} }, null].some(isKeptInput)).toBe(false)
  })
})

describe('a form of more than texts (#2202)', () => {
  interface Form { name: string; several: boolean }
  const isForm = (value: unknown): value is Form => isGroup(value) && isText(value.name) && typeof value.several === 'boolean'
  const FIRST: Form = { name: '', several: false }
  const open = (about: string) => {
    let form: ReturnType<typeof useUnsentForm<Form>> | null = null
    const Opened = () => {
      form = useUnsentForm('registry-field.acme', about, FIRST, isForm)
      return null
    }
    renderToStaticMarkup(createElement(Opened))
    return form!
  }

  test('is there again as it was, until it is sent or taken back, and only about the same thing in the same state', () => {
    const form = open('field-1 3')
    form.change({ name: 'Region' })
    form.change({ several: true })
    expect(open('field-1 3').form).toEqual({ name: 'Region', several: true })
    expect([open('field-1 4').form, open('field-2 3').form]).toEqual([FIRST, FIRST])
    open('field-2 3').forget()
    expect(open('field-1 3').form.name).toBe('Region')
    open('field-1 3').forget()
    expect([open('field-1 3').form, kept.size]).toEqual([FIRST, 0])
  })

  test('of an older version of the page is left alone', () => {
    keepUnsent('registry-field.acme', { about: 'field-1 3', form: { name: 'Region' } })
    expect(open('field-1 3').form).toEqual(FIRST)
  })
})
