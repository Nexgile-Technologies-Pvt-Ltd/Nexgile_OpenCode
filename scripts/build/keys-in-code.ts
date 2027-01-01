/**
 * Which keys of `en.json` a piece of code names. The builds use it to leave out the words that no page of theirs can show:
 * the web app's strings in four chunks (`apps/web/build/locale-split.ts`), the desktop app's without those of the web pages
 * (`apps/electron/vite/desktop-strings.ts`).
 */
import { KEY_CONTEXTS } from '@nexgile/shared/i18n/contexts'

const PLURAL = /_(?:zero|one|two|few|many|other)$/
/** A key's context suffix (`_personalSpace`), which comes before a plural's. */
const CONTEXT = new RegExp(`_(?:${KEY_CONTEXTS.join('|')})$`)
/** The key a piece of code names for `key`: without its plural form and its context (`a.b_personalSpace_one` is `a.b`'s). */
export const namedAs = (key: string) => key.replace(PLURAL, '').replace(CONTEXT, '')
/**
 * A dotted name in code: `web.account.tabs.profile` (keys hold no `$`, so a template's `${` ends one). It starts where a word starts: looked for
 * from every letter on, a file with a long word (a program as base64) takes the square of its length.
 */
const DOTTED = /(?<!\w)[A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)+/g
/**
 * A dotted string that a template's expression or a concatenation continues: `` `projectIcon.${ ``,
 * `` `web.notifications.unsubscribe.question.type${ `` or `'model.' +`. Every key that starts with it is named.
 */
const PREFIX = /[`'"]([A-Za-z_][\w-]*(?:\.[\w-]*)+)(?=\$\{|[`'"]\s*\+)/g

/** What each piece of code says, read once: a build asks for the same thousands of modules for each of its areas. */
const read = new Map<string, { dotted: ReadonlySet<string>; prefixes: readonly string[] }>()
function readOnce(source: string) {
  let found = read.get(source)
  if (!found) {
    found = { dotted: new Set(Array.from(source.matchAll(DOTTED), ([name]) => name)), prefixes: Array.from(source.matchAll(PREFIX), (match) => match[1]!) }
    read.set(source, found)
  }
  return found
}

/**
 * The keys of `messages` that `code` names. A name that is a plural's base (`chat.files` for `chat.files_one` and
 * `chat.files_other`) takes its forms, and a name takes its wordings for a context (`web.usage.intro_personalSpace`,
 * also in plural forms).
 */
export function keysNamed(messages: Readonly<Record<string, string>>): (code: Iterable<string>) => (key: string) => boolean {
  const byBase = new Map<string, string[]>()
  for (const key of Object.keys(messages)) {
    const base = namedAs(key)
    byBase.set(base, [...(byBase.get(base) ?? []), key])
    // A plural with a context is asked for by the plural's own name too (`t('a.b', { count })` names `a.b`)
    const plural = key.replace(PLURAL, '')
    if (plural !== base && plural !== key) byBase.set(plural, [...(byBase.get(plural) ?? []), key])
  }
  return (code) => {
    const named = new Set<string>()
    const prefixes = new Set<string>()
    for (const source of code) {
      const { dotted, prefixes: begun } = readOnce(source)
      for (const name of dotted) for (const key of byBase.get(name) ?? []) named.add(key)
      for (const prefix of begun) prefixes.add(prefix)
    }
    const sortedPrefixes = [...prefixes]
    return key => named.has(key) || sortedPrefixes.some(prefix => key.startsWith(prefix))
  }
}
