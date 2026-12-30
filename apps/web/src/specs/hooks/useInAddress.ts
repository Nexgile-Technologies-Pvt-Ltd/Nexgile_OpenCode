import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { currentPath, onEveryMove } from '../../shell/router'

const searchNow = () => (typeof window === 'undefined' ? '' : window.location.search)

/**
 * What a page shows and its address says too, such as the filters of a list: a copied address, a reload, and Back from a row show the
 * same. The page changes its address in place, so Back leaves the page instead of undoing each choice.
 *
 * It goes the other way round too: whoever moves to another address of the same page (the page's own entry in the menu, a link with other
 * filters, Back and Forward) sees what that address says. The shell draws a page anew only when the path changes.
 *
 * `write` gives the query for a value, with its `?`, or nothing; its second argument is the query as it is, for a page that is not alone in it.
 * `isOwn`: whether an address of this path is still of this page, where another query is another page.
 */
export function useInAddress<T>(
  read: (search: string) => T,
  write: (value: T, search: string) => string,
  isOwn: (search: string) => boolean = () => true,
): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState(() => read(searchNow()))
  const [path] = useState(() => (typeof window === 'undefined' ? '' : currentPath()))
  const how = useRef({ read, write, isOwn })
  useEffect(() => { how.current = { read, write, isOwn } })
  useEffect(() => {
    const { pathname, search, hash } = window.location
    // the page may stand for a moment while the next one is loaded: that address is not its own
    if (currentPath() !== path || !how.current.isOwn(search)) return
    const next = how.current.write(value, search)
    if (next !== search) window.history.replaceState(window.history.state, '', `${pathname}${next}${hash}`)
  }, [path, value])
  useEffect(() => onEveryMove(() => {
    const { search } = window.location
    if (currentPath() !== path || !how.current.isOwn(search)) return
    const next = how.current.read(search)
    setValue((now) => (how.current.write(now, search) === how.current.write(next, search) ? now : next))
  }), [path])
  return [value, setValue]
}

/** The longest choice that is read or written: what somebody typed into a search. */
const LONGEST = 200

/** What the parameters of `none` say in a query. One that is missing, or that says what `allowed` does not have, is as in `none`. */
export function readChoices<T extends { readonly [K in keyof T]: string }>(search: string, none: T, allowed: Allowed<T> = {}): T {
  const params = new URLSearchParams(search)
  const read = Object.keys(none).map((key) => {
    const [value, choices] = [params.get(key)?.slice(0, LONGEST), allowed[key as keyof T] as readonly string[] | undefined]
    return [key, value !== undefined && (choices?.includes(value) ?? true) ? value : none[key as keyof T]]
  })
  return Object.fromEntries(read) as T
}

/** `search` with these choices. What says the same as `none` is left out, and what else stands in it stays as it is written. */
export function writeChoices<T extends { readonly [K in keyof T]: string }>(search: string, none: T, value: T): string {
  const parts = search.replace(/^\?/, '').split('&').filter((part) => part !== '' && !Object.hasOwn(none, part.split('=', 1)[0]!))
  for (const key of Object.keys(none) as (keyof T & string)[]) if (value[key] !== none[key]) parts.push(`${key}=${encodeURIComponent(value[key].slice(0, LONGEST))}`)
  return parts.length === 0 ? '' : `?${parts.join('&')}`
}

type Allowed<T> = { readonly [K in keyof T]?: readonly T[K][] }

/**
 * Choices of a page that each have a parameter of their own, such as the type and the state of a list (`?type=bugfix&phase=design`). `none`
 * is how the page opens. `allowed` has the values of each choice that is no free text.
 */
export function useChoicesInAddress<T extends { readonly [K in keyof T]: string }>(none: T, allowed?: Allowed<T>): [T, Dispatch<SetStateAction<T>>] {
  return useInAddress<T>((search) => readChoices(search, none, allowed), (value, search) => writeChoices(search, none, value))
}

/** What stands in a search field that is sent with a button: the words that the page shows, until somebody types others. */
export function useTyped(search: string): [string, (words: string) => void] {
  const [typed, setTyped] = useState({ of: search, words: search })
  // Back and Forward, or a link: what was typed belongs to the search before
  if (typed.of !== search) setTyped({ of: search, words: search })
  return [typed.words, (words) => setTyped({ of: search, words })]
}

const NO_WORDS = { q: '' }
export const wordsOf = (search: string): string => readChoices(search, NO_WORDS).q
export const withWords = (words: string, search: string): string => writeChoices(search, NO_WORDS, { q: words.trim() })

/** The words that a list of the page is searched for, as `q` beside what else the address says. For a page that has its whole list. */
export function useWordsInAddress(): [string, Dispatch<SetStateAction<string>>] {
  return useInAddress(wordsOf, withWords)
}
