/** The form for the kinds of things and links of a knowledge base (KBS-9): what somebody has written, what is wrong with it, and what is sent. Pure. */
import type { CallInput } from '../api/client.ts'
import type { TextKey } from '../i18n/index.ts'
import type { FactLink, FactsView } from './facts.ts'

/** As the Runtime has them (`packages/agent-runtime/src/knowledge-facts/map.ts`). */
export const KIND_LIMITS = { kinds: 40, links: 80, title: 80, about: 300 } as const

export interface WrittenKind {
  /** Of this row, for as long as the form is open. */
  key: string
  /** Null: it is new, and gets one from its name. */
  id: string | null
  title: string
  about: string
}
export interface WrittenLink {
  key: string
  id: string | null
  /** The keys of two kinds. Empty: not chosen yet. */
  from: string
  to: string
  title: string
  back: string
  one: NonNullable<FactLink['one']> | ''
  about: string
}
export interface WrittenKinds {
  kinds: WrittenKind[]
  links: WrittenLink[]
  trusted: string[]
}

/** The id of a kind is its key too: no two have the same one, and those of new rows have a sign that no id has. */
export const writtenKinds = ({ kinds, links, trusted }: Pick<FactsView, 'kinds' | 'links' | 'trusted'>): WrittenKinds => ({
  kinds: kinds.map(({ id, title, about }) => ({ key: id, id, title, about })),
  links: links.map(({ id, from, to, title, back, one, about }) => ({ key: id, id, from, to, title, back, one: one ?? '', about })),
  trusted: trusted.toSorted(),
})
let rows = 0
const newKey = (): string => `+${++rows}`
export const newKind = (title = ''): WrittenKind => ({ key: newKey(), id: null, title, about: '' })
export const newLink = (from = '', title = '', to = '', back = ''): WrittenLink => ({ key: newKey(), id: null, from, to, title, back, one: '', about: '' })

/** Something to begin with: the words are those of the reader's language, and all of it can be changed. */
export function exampleKinds(t: (key: TextKey) => string): Pick<WrittenKinds, 'kinds' | 'links'> {
  const [supplier, part, unit, order] = [newKind(t('bases.facts.example.supplier')), newKind(t('bases.facts.example.part')), newKind(t('bases.facts.example.unit')), newKind(t('bases.facts.example.order'))]
  return {
    kinds: [supplier, part, unit, order],
    links: [
      newLink(supplier.key, t('bases.facts.example.delivers'), part.key, t('bases.facts.example.isDelivered')), newLink(part.key, t('bases.facts.example.builtInto'), unit.key, t('bases.facts.example.contains')),
      newLink(order.key, t('bases.facts.example.waitsFor'), unit.key, t('bases.facts.example.isWaitedFor')),
    ],
  }
}

/** By the name of the field: `<key>.title`, `<key>.from`, `<key>.to`. In the order of the form. */
export type WrongKinds = Readonly<Record<string, TextKey>>
export function wrongKinds({ kinds, links }: WrittenKinds): WrongKinds {
  const wrong: Record<string, TextKey> = {}
  const seen = new Set<string>()
  for (const { key, title } of kinds) {
    const said = title.trim().toLocaleLowerCase()
    if (said === '') wrong[`${key}.title`] = 'bases.facts.wrong.noName'
    else if (seen.has(said)) wrong[`${key}.title`] = 'bases.facts.wrong.twice'
    seen.add(said)
  }
  for (const { key, from, to, title } of links) {
    if (!kinds.some((kind) => kind.key === from)) wrong[`${key}.from`] = 'bases.facts.wrong.noKind'
    if (title.trim() === '') wrong[`${key}.title`] = 'bases.facts.wrong.noWords'
    if (!kinds.some((kind) => kind.key === to)) wrong[`${key}.to`] = 'bases.facts.wrong.noKind'
  }
  return wrong
}

/** `Bestellung für Übersee` becomes `bestellung-fuer-uebersee`. No two are the same, and one that was taken away comes back with its facts. */
export function idFor(title: string, taken: ReadonlySet<string>): string {
  const plain = title.toLowerCase().replaceAll('ä', 'ae').replaceAll('ö', 'oe').replaceAll('ü', 'ue').replaceAll('ß', 'ss').normalize('NFD').replace(/\p{M}+/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^[-\d]+|-+$/g, '').slice(0, 55).replace(/-+$/, '')
  const base = plain === '' ? 'one' : plain
  let id = base
  for (let number = 2; taken.has(id); number++) id = `${base}-${number}`
  return id
}

type Body = NonNullable<CallInput<'knowledge_facts.set_kinds'>['body']>
export function bodyOfKinds({ kinds, links, trusted }: WrittenKinds, kindsVersion: number): Body {
  const idsOf = (all: ReadonlyArray<{ key: string; id: string | null; title: string }>): Map<string, string> => {
    const taken = new Set(all.flatMap(({ id }) => (id === null ? [] : [id])))
    return new Map(all.map(({ key, id, title }) => {
      const own = id ?? idFor(title, taken)
      taken.add(own)
      return [key, own]
    }))
  }
  const [ofKinds, ofLinks] = [idsOf(kinds), idsOf(links)]
  return {
    kinds: kinds.map(({ key, title, about }) => ({ id: ofKinds.get(key)!, title: title.trim(), about: about.trim() })),
    links: links.map(({ key, from, to, title, back, one, about }) => ({ id: ofLinks.get(key)!, title: title.trim(), back: back.trim(), from: ofKinds.get(from)!, to: ofKinds.get(to)!, one: one === '' ? null : one, about: about.trim() })),
    trusted: trusted.toSorted(), kindsVersion,
  }
}

/** Without the keys of the rows, which say nothing to anybody. */
export const isSameKinds = (one: WrittenKinds, other: WrittenKinds): boolean => JSON.stringify(bodyOfKinds(one, 0)) === JSON.stringify(bodyOfKinds(other, 0))
