/**
 * What a person wrote in a form of Studio and did not send. It stays in the tab, so that it is there again after another page, a reload, a
 * new sign-in and a session that ended by itself. It goes when it was sent, when the person takes it back, when they sign out
 * (`security/clear-browser-data.ts`), and with the tab. Files have drafts of their own (`code/kept-drafts.ts`).
 *
 * The name of each holds the person, so that nobody else who signs in here is shown it.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { STUDIO_UNSENT_PREFIX } from '../security/clear-browser-data'
import { sessionStore } from '../shell/session'
import { isInPageOnly, steadyStorage } from '../shell/steady-storage'

/** A browser that keeps nothing, or has no room for so much: then the page itself has it until it is loaded again. */
const ofTab = steadyStorage('session')
const nameOf = (place: string) => `${STUDIO_UNSENT_PREFIX}${sessionStore.snapshot().session?.user.id ?? ''}.${place}`

/** Null: nothing is kept there. `isOne`: a tab that is open since an older version of the page may have kept it in another form. */
export function unsentOf<T>(place: string, isOne: (kept: unknown) => kept is T): T | null {
  try {
    const kept: unknown = JSON.parse(ofTab.getItem(nameOf(place)) ?? 'null')
    return isOne(kept) ? kept : null
  } catch {
    return null
  }
}

/** Null: there is nothing to keep any more. False: a reload loses it, because this browser keeps nothing or has no room for so much. */
export function isKeptUnsent(place: string, what: unknown): boolean {
  const name = nameOf(place)
  // What stood there goes first: when the new words find no room, the old ones must not come back in their place after a reload
  ofTab.removeItem(name)
  if (what !== null) ofTab.setItem(name, JSON.stringify(what))
  return !isInPageOnly('session', name)
}
export const keepUnsent = (place: string, what: unknown): void => void isKeptUnsent(place, what)

export const isText = (kept: unknown): kept is string => typeof kept === 'string'
export const isGroup = (kept: unknown): kept is Record<string, unknown> => typeof kept === 'object' && kept !== null && !Array.isArray(kept)
/** Each field with what was typed into it. */
export const isTyped = (kept: unknown): kept is Record<string, string> => isGroup(kept) && Object.values(kept).every(isText)

const isNewText = (kept: unknown): kept is { was: string; is: string } => isGroup(kept) && isText(kept.was) && isText(kept.is)
/** What is kept of one text. A text that changes another one comes back only as long as that one is the same, as the fields of a form below. */
export function unsentTextOf(place: string, was = ''): string | null {
  const whole = unsentOf(place, isText)
  if (was === '' || whole !== null) return whole
  const kept = unsentOf(place, isNewText)
  return kept?.was === was ? kept.is : null
}

/** One text. The component that uses it has the same name as its `key`. `was`: what the form shows before anybody types, which is not kept. */
export function useUnsentText(place: string, was = ''): [text: string, setText: (text: string) => void] {
  const [text, setText] = useState(() => unsentTextOf(place, was) ?? was)
  const change = useCallback((next: string) => {
    keepUnsent(place, next === was ? null : was === '' ? next : { was, is: next })
    setText(next)
  }, [place, was])
  return [text, change]
}

type Fields<Field extends string> = Readonly<Record<Field, string>>
const isForm = (kept: unknown): kept is Record<'was' | 'is', Record<string, string>> => isGroup(kept) && isTyped(kept.was) && isTyped(kept.is)
const isSame = (a: Fields<string>, b: Fields<string>): boolean => Object.keys({ ...a, ...b }).every((field) => a[field] === b[field])

/**
 * The texts of one form, each under its name. `was`: what the form shows before anybody types. What was typed comes back only as long as the form
 * still begins with the same: when somebody else changed it meanwhile, their words are not written over by a press of somebody who never saw them.
 * `forget`: it was sent, or taken back. `isKept`: false for words that must not stay in the browser.
 */
export function useUnsentFields<Field extends string>(place: string, was: Fields<Field>, isKept = true): { first: Fields<Field>; fields: Fields<Field>; type(field: Field, text: string): void; forget(): void } {
  const [first] = useState(was)
  const [fields, setFields] = useState<Fields<Field>>(() => {
    const kept = isKept ? unsentOf(place, isForm) : null
    return kept && isSame(kept.was, first) ? { ...first, ...kept.is } : first
  })
  const now = useRef(fields)
  const type = useCallback((field: Field, text: string) => {
    now.current = { ...now.current, [field]: text }
    if (isKept) keepUnsent(place, isSame(now.current, first) ? null : { was: first, is: now.current })
    setFields(now.current)
  }, [place, first, isKept])
  const forget = useCallback(() => keepUnsent(place, null), [place])
  useEffect(() => {
    if (!isKept) forget()
  }, [isKept, forget])
  return { first, fields, type, forget }
}

/**
 * A form that has more than texts, as one value. `about` says what it is about and in which state that is: as above, what was chosen comes back only
 * for the same. A place keeps one form, the last that was typed into.
 */
export function useUnsentForm<Form extends object>(place: string, about: string, first: Form, isOne: (kept: unknown) => kept is Form): { form: Form; change(part: Partial<Form>): void; forget(): void } {
  const [form, setForm] = useState<Form>(() => {
    const kept = unsentOf(place, isGroup)
    return kept?.about === about && isOne(kept.form) ? kept.form : first
  })
  const now = useRef(form)
  const change = useCallback((part: Partial<Form>) => {
    now.current = { ...now.current, ...part }
    keepUnsent(place, { about, form: now.current })
    setForm(now.current)
  }, [place, about])
  // What was typed about something else stays: only the last one is kept, and this form has not typed over it
  const forget = useCallback(() => {
    if (unsentOf(place, isGroup)?.about === about) keepUnsent(place, null)
  }, [place, about])
  return { form, change, forget }
}
