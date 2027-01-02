/**
 * Tells the Runtime that something of ours broke in this browser. Its log then has one line with the kind of the mistake and its place in our files, and the
 * person gets the number of that line (docs/agents/log.md#from-a-number-to-the-line).
 */
import { hearMistakes as hear, mistakeOf, toldOnce } from '@nexgile/ui/broken-page'
import { PAGES } from '../pages/index.ts'
import type { Console } from '../state/console.tsx'

type Shared = Pick<Console, 'client' | 'address'>
type Broken = { page: string; error: string; at: string | null; isGone: boolean }

const files = (): string => new URL('assets/', document.baseURI).href

/** Never the address itself, which has ids in it, and when somebody has mistyped it anything at all. */
function pageAt(address: Console['address']): string {
  const place = address.get()
  if (place.kind === 'area') return PAGES.some(({ path }) => path === place.page) ? place.page : 'other'
  return place.kind === 'work' ? 'work' : place.kind
}

const tellers = new WeakMap<Console['client'], (broken: Broken) => Promise<string | null>>()
function tellerOf(client: Console['client']): (broken: Broken) => Promise<string | null> {
  const known = tellers.get(client)
  if (known) return known
  const build = document.querySelector<HTMLMetaElement>('meta[name="runtime-build"]')?.content
  const teller = toldOnce<Broken>((broken) => client('broken_pages.tell', { body: { ...broken, build: build ? build.slice(0, 80) : null } }).then(({ number }) => number))
  tellers.set(client, teller)
  return teller
}

/** Answers the number of the line in the log, or null when nobody could be told. `isGone`: the page does not stand any more. */
export const tellBroken = ({ client, address }: Shared, error: unknown, { isGone }: { isGone: boolean }): Promise<string | null> =>
  tellerOf(client)({ page: pageAt(address), ...mistakeOf(error, files()), isGone })

export const hearMistakes = (shared: Shared): void => hear(files(), (error) => void tellBroken(shared, error, { isGone: false }))
