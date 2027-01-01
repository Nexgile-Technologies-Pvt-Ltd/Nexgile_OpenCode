/** What somebody looks for in a list stands in the address: it is still there after a reload, and when they come back from what they found (#2215). */
import { startOf } from '@nexgile/agent-spec/cut'
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { navigateShell, useShellSearch } from '../shell/router'

/** As long as the fields let a person type. */
const MOST = 200
export const wordsIn = (search: string, name: string): string => startOf(new URLSearchParams(search).get(name) ?? '', MOST)
/** The query with these words in it, and without the name when there are none. Nothing else of it changes. */
export function withWords(search: string, name: string, words: string): string {
  const query = new URLSearchParams(search)
  if (words === '') query.delete(name)
  else query.set(name, words)
  const next = query.toString()
  return next && `?${next}`
}
/** Back goes to the page before, not to the words before. */
function putWords(name: string, words: string): void {
  const { pathname, search, hash } = window.location
  navigateShell(`${pathname}${withWords(search, name, words)}${hash}`, { replace: true })
}

/** The words under `name` in the address, for a field that asks the service (`useTypedSearch`). */
export function useWordsInAddress(name: string): [asked: string, onSearch: (words: string) => void] {
  const asked = wordsIn(useShellSearch(), name)
  return [asked, useCallback((words: string) => putWords(name, words), [name])]
}

const SETTLE_MS = 300
/**
 * The same for a field that finds with each letter. The address has the words when the typing stops. As long as the list is there, the words in the field hold: a link beside it may lead to an
 * address without them, such as from one unit that was found to the next.
 */
export function useFindInAddress(name: string): [words: string, setWords: (words: string) => void] {
  const [words, setWords] = useState(() => (typeof window === 'undefined' ? '' : wordsIn(window.location.search, name)))
  const isTyped = useRef(false)
  // A layout effect, as in `useTypedSearch`: a page that the person has left changes no address
  useLayoutEffect(() => {
    if (!isTyped.current) return
    const timer = setTimeout(() => {
      isTyped.current = false
      putWords(name, words.trim())
    }, SETTLE_MS)
    return () => clearTimeout(timer)
  }, [name, words])
  return [words, useCallback((next: string) => {
    isTyped.current = true
    setWords(next)
  }, [])]
}

/** The same for what is chosen above a list: which of its lines are shown. The first choice is not in the address. */
export function useChoiceInAddress<T extends string>(name: string, choices: readonly T[], first: T): [chosen: T, choose: (next: T) => void] {
  const [chosen, setChosen] = useState<T>(() => (typeof window === 'undefined' ? first : (choices.find((one) => one === wordsIn(window.location.search, name)) ?? first)))
  return [chosen, useCallback((next: T) => {
    setChosen(next)
    putWords(name, next === first ? '' : next)
  }, [name, first])]
}
