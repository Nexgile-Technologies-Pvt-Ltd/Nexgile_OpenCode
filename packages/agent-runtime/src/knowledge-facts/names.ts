/** The names of things as documents write them, and when two of them can mean the same thing (docs/agents/knowledge-facts.md). Pure. */
import { comparable } from '@nexgile/agent-spec/documents'

export const LONGEST_NAME = 300

/** The forms of companies, in the languages of our customers. "Nordwerk" and "Nordwerk GmbH" can be one company, or two of one group. */
const FORMS = [
  'gmbh & co. kgaa', 'gmbh & co. kg', 'gmbh & co kg', 'gmbh und co. kg', 'ag & co. kg', 'ug (haftungsbeschränkt)', 'gesellschaft mbh', 'ges.m.b.h.', 'g.m.b.h.', 'mbh', 'gmbh', 'ggmbh', 'ag', 'kg', 'kgaa', 'ohg', 'gbr', 'ug', 'e.k.', 'e. k.', 'ek', 'e.v.', 'e. v.', 'eg', 'se',
  'inc.', 'inc', 'incorporated', 'corp.', 'corp', 'corporation', 'co.', 'company', 'ltd.', 'ltd', 'limited', 'llc', 'l.l.c.', 'llp', 'plc', 'lp',
  's.a.', 'sa', 's.a.s.', 'sas', 's.a.r.l.', 'sarl', 's.r.l.', 'srl', 's.p.a.', 'spa', 's.l.', 'sl', 'b.v.', 'bv', 'n.v.', 'nv', 'a.s.', 'a/s', 'as', 'ab', 'oy', 'oyj', 'aps', 'sp. z o.o.', 's.r.o.', 'd.o.o.', 'kft.', 'kft',
]
  // a key has no full stop at its end
  .map((form) => form.replace(/\.$/u, '')).sort((a, b) => b.length - a.length)

/** Two names with the same key are the same name: only capital letters, spaces and signs around it are different. */
export const keyOf = (name: string): string => comparable(name).replace(/^[\s"'„“”«»‚‘’([{]+|(?<![\s"'„“”«»‚‘’)\]},;:!?])[\s"'„“”«»‚‘’)\]},;:!?]+$/gu, '').replace(/(?<!\.)\.+$/u, '')

/** Two names with the same one can mean the same thing: "Nordwerk GmbH" and "NORDWERK", "P-20" and "P 20", "Müller" and "Mueller". */
export function looseOf(name: string): string {
  let key = keyOf(name)
  for (let again = true; again; ) {
    again = false
    for (const form of FORMS) {
      const at = key.length - form.length
      if (at > 1 && key.endsWith(form) && /[\s,]/u.test(key[at - 1]!)) {
        key = key.slice(0, at).replace(/(?<![\s,&])[\s,&]+$/u, '')
        again = key.length > 1
        break
      }
    }
  }
  const plain = key.replaceAll('ä', 'ae').replaceAll('ö', 'oe').replaceAll('ü', 'ue').replaceAll('ß', 'ss').normalize('NFD').replace(/\p{M}+/gu, '')
  const bare = plain.replace(/[^\p{L}\p{N}]+/gu, '')
  // two numbers beside each other stay two: "4-11" is not "411"
  return bare === '' ? key : /\p{N}[^\p{L}\p{N}]+\p{N}/u.test(plain) ? plain.replace(/[^\p{L}\p{N}]+/gu, ' ').trim() : bare
}

/**
 * "Unit U-3" and "U-3" are one unit, and a model writes now the one and now the other. A name without its kind has to be able to stand alone, so "Hall 3"
 * stays as it is: a "3" stands in many questions that mean something else.
 */
export function withoutKind(name: string, { id, title }: { id: string; title: string }): string {
  const lower = name.toLowerCase()
  const word = [title, id].find((one) => lower.startsWith(`${one.toLowerCase()} `))
  if (word === undefined) return name
  const rest = name.slice(word.length).trim()
  const signs = keyOf(rest).replace(/[^\p{L}\p{N}]+/gu, '')
  return signs.length >= (/\p{L}/u.test(signs) ? 2 : 3) ? rest : name
}

export interface NameKeys {
  key: string
  loose: string
}
/** What a question can mean by a name: every group of words that stand beside each other in it, the longest first. */
export interface Phrase extends NameKeys {
  /** The first word and the one behind the last, counted from 0. */
  from: number
  to: number
  /** As it stands in the question. */
  text: string
}
const MOST_WORDS = 10
const MOST_PHRASES = 1_500

export function phrasesIn(question: string): Phrase[] {
  const said = question.normalize('NFKC').split(/\s+/u).filter(Boolean)
  const phrases: Phrase[] = []
  for (let length = Math.min(MOST_WORDS, said.length); length > 0; length--) {
    for (let from = 0; from + length <= said.length && phrases.length < MOST_PHRASES; from++) {
      const text = said.slice(from, from + length).join(' ')
      const key = keyOf(text)
      if (!/[\p{L}\p{N}]/u.test(key)) continue
      const phrase = { from, to: from + length, text }
      phrases.push({ ...phrase, key, loose: looseOf(text) })
      // "the orders of Nordwerk's", "die Aufträge des Nordwerks"
      const whose = /^(.{4,}?)(?:['’]s|s['’]?)$/u.exec(key)?.[1]
      if (whose !== undefined) phrases.push({ ...phrase, text: text.slice(0, whose.length + Math.max(0, text.toLowerCase().indexOf(whose))), key: whose, loose: looseOf(whose) })
    }
  }
  return phrases
}

/** How another system can have written this name: a graph finds only what is the same letter by letter. A name of nothing but digits can be a number there. */
export function writtenLike(name: string): Array<string | number> {
  const bare = name.normalize('NFKC').trim().replace(/^[\s"'„“”«»‚‘’([{]+|[\s"'„“”«»‚‘’)\]},;:!?.]+$/gu, '')
  const forms = [name, bare, bare.toUpperCase(), bare.toLowerCase(), bare.toLowerCase().replace(/(?<!\p{L})\p{L}/gu, (sign) => sign.toUpperCase())].filter((one) => one !== '')
  return [...new Set<string | number>([...forms, ...(/^[1-9]\d{0,14}$/.test(bare) ? [Number(bare)] : [])])]
}
