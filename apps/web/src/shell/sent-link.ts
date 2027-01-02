/**
 * A link that somebody sent (QAL, #1865). Between the one who copies it and the one who presses it stands a chat, a mail or a document,
 * and each of them does something to it: the full stop of the sentence or the bracket around the link goes along, `&` becomes `&amp;`,
 * `#` and `?` are written as `%23` and `%3F`, and words for counting visitors are added. Each of these led to "Page not found", or to a list
 * whose filter was gone without a word.
 *
 * `main.tsx` mends the address before anything reads it (`mend-address.ts`) so a mended address is all that the app ever sees. Only addresses of an
 * organisation, of what is shared with a guest and of the pages behind the links of our emails are mended, and only at their end, where the app itself
 * writes none of these signs: what a person typed (a search, a label) stays as it is.
 *
 * The links that hold a secret after `#` (`/invite#token=…`) go through the same programs, and some of these write the whole address anew. A secret is
 * made of letters, digits, `-`, `_` and `.` between them, so what stands behind it is never a part of it.
 *
 * A project's key in small letters is another matter: whoever types an address by hand writes `/specs/shop`. The page is looked for as it
 * was asked for first, and in capitals only once it is not there (`inCapitals`, `NotFoundPage`).
 */

/** Signs that end a sentence or stand around a link, also those of Chinese and Japanese, blanks, and signs without a width. */
const AT_THE_END = /[\s.,;:!?…*~`|\\'"’‘“”«»‹›()[\]{}<>。、，．；：！？）」』】》\u200b-\u200d\u2060\ufeff]+$/u
/** The same where a name may end in a full stop: a part of the design (`DESIGN_BLOCK_NAME_PATTERN`). */
const NAMED_FREELY = /\/design\/components\/[^/]+$/
const HTML_AT_THE_END = /(?:&(?:amp;)?(?:gt|lt|quot|apos|nbsp);[.,;:!?)\]}'*]*)+$/i

/** What a person typed, or a file, a table and a part of the design are called: it may end as it likes. */
const TYPED = new Set(['q', 'label', 'name', 'file', 'match', 'table', 'column', 'repository', 'system', 'testAddress', 'part', 'section', 'block', 'place'])
/** What the app itself chose: an id, a key, a number, words of a list. */
const CHOSEN = /^(?:[a-z0-9_:,-]|%2C|%3A)+$/i
const PLACE = /^(?:[a-z0-9_/-]|%2F)+$/i
/** Added by programs that count who comes from where; no page of the app reads them. */
const COUNTED = /^(?:utm_[a-z_]+|fbclid|gclid|msclkid|mc_[ce]id|_hs(?:enc|mi)|mkt_tok|igshid)$/

const MENDED = /^\/(?:o|shared|answer|f|p|previews)\//
/** The pages behind the links with a secret, and the other pages of the emails that stand for themselves. */
const MENDED_ALONE = /^\/(?:sign-in|invite|guest-invite|setup-step|way-back|unsubscribe|legal\/[a-z-]+(?:\/[a-z-]+)?|account(?:\/[a-z-]+)*)\/?(?![\w/-])/
/** Where the query holds nothing but choices, apart from `TYPED`. A new chat of Cowork can have its first words in the address. */
const QUERY_MENDED = /^\/(?:o\/[^/]+\/specs|shared)(?:\/|$)/
/** In a workspace of Cowork: which workstream, chat or scheduled task, which of its threads, and what of it. */
const WORKSPACE = /^\/o\/[^/]+\/agents\/w\/[^/]+$/
const WITHIN_WORKSPACE = new Set(['route', 'thread', 'show'])

/** `coded` without the signs at its end, whether they are written as they are or in percent. */
function withoutEnd(coded: string, atTheEnd = AT_THE_END): string {
  let words: string
  try {
    words = decodeURIComponent(coded)
  } catch {
    return coded
  }
  const extra = Array.from(atTheEnd.exec(words)?.[0] ?? '')
  let left = coded
  for (const sign of extra.reverse()) {
    if (left.endsWith(sign)) left = left.slice(0, -sign.length)
    else left = left.slice(0, -3 * new TextEncoder().encode(sign).length)
  }
  return left
}

type Address = Pick<Location, 'pathname' | 'search' | 'hash'>

/** The app writes no longer address. One that somebody made a million signs long would keep the page busy before it is even drawn. */
export const MENDED_MAX = 4_000

/** The address that was meant, or null when nothing has to be mended. */
export function mendedAddress(at: Address): string | null {
  if (!(MENDED.test(at.pathname) || MENDED_ALONE.test(at.pathname)) || at.pathname.length + at.search.length + at.hash.length > MENDED_MAX) return null
  let path = at.pathname
  let search = at.search.slice(1)
  let hash = at.hash.slice(1)

  const coded = /%(?:3F|23)/i.exec(path)
  if (coded && search === '' && hash === '') {
    const rest = path.slice(coded.index + 3)
    path = path.slice(0, coded.index)
    const [query, ...place] = coded[0] === '%23' ? ['', rest] : rest.split(/%23/i)
    search = query ?? ''
    hash = place.join('%23')
  }
  search = search.replace(HTML_AT_THE_END, '').replace(/&amp;/gi, '&')
  if (search !== '' && !search.includes('=')) search = search.replace(/%3D/gi, '=').replace(/%26/g, '&')

  // the name and the secret of a link (`#token=…`), of which the sign between them was coded
  if (!hash.includes('=')) hash = hash.replace(/^([a-z]+)%3D/i, '$1=')

  // Only the last part of an address can have something behind it
  if (hash !== '') hash = withoutEnd(hash.replace(HTML_AT_THE_END, '').replace(/\/+$/, ''))
  const all = search.split('&')
  const asked = all.filter(part => !COUNTED.test(part.split('=', 1)[0]!))
  const last = asked.at(-1)
  if (hash === '' && last?.includes('=') && last === all.at(-1)) {
    const [name, value] = [last.split('=', 1)[0]!, withoutEnd(last.slice(last.indexOf('=') + 1).replace(/\/+$/, ''))]
    const isMeant = QUERY_MENDED.test(path) ? !TYPED.has(name) && CHOSEN.test(value) : WORKSPACE.test(path) && WITHIN_WORKSPACE.has(name) && PLACE.test(value)
    if (isMeant) asked[asked.length - 1] = `${name}=${value}`
  }
  search = asked.filter(Boolean).join('&')
  if (search === '' && hash === '') {
    path = path.replace(HTML_AT_THE_END, '')
    path = NAMED_FREELY.test(path) ? withoutEnd(path, new RegExp(AT_THE_END.source.replace('\\s.', '\\s'), 'u')) : withoutEnd(path)
  }

  const mended = `${path}${search && `?${search}`}${hash && `#${hash}`}`
  return mended === `${at.pathname}${at.search}${at.hash}` ? null : mended
}

/** The keys that stand behind these words of an address: `items/SHOP-12`. */
const KEYED = new Set(['items', 'feedback', 'themes', 'open-points', 'changes'])

/** The same address with the project's key and the key of the thing in capitals; null when they are, or when it is no address of a project. */
export function inCapitals(pathname: string): string | null {
  const parts = pathname.split('/')
  if (parts[1] !== 'o' || parts[3] !== 'specs' || !/^[a-z][a-z0-9]{1,5}$/i.test(parts[4] ?? '')) return null
  const written = parts.map((part, at) => (at === 4 || (KEYED.has(parts[at - 1]!) && /^[a-z][a-z0-9]{1,5}-\d+$/i.test(part)) ? part.toUpperCase() : part)).join('/')
  return written === pathname ? null : written
}
