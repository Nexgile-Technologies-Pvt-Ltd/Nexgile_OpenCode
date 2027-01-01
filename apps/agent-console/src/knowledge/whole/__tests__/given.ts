/** Circles and lines as the Runtime gives them (KNW-5), for the tests of the picture. */
import type { Kinds } from '../../facts.ts'
import type { Circle, Line } from '../layout.ts'

const about = ''
export const MAP = {
  kinds: ['pump', 'order', 'supplier', 'person', 'unit', 'building', 'site', 'contract'].map((id) => ({ id, title: `${id[0]!.toUpperCase()}${id.slice(1)}`, about })),
  links: [
    { id: 'waits', title: 'waits for', back: 'is waited for by', from: 'order', to: 'pump', one: null, about }, { id: 'delivers', title: 'delivers', back: '', from: 'supplier', to: 'pump', one: null, about },
    { id: 'replaces', title: 'replaces', back: '', from: 'pump', to: 'pump', one: null, about },
  ],
} as Kinds

/** A kind as the picture has it at first sight. */
export const kindOf = (kind: string, things: number, more: Partial<Circle> = {}): Circle => ({ place: kind, inside: null, what: 'kind', kind, thing: null, names: null, things, facts: things, opens: things > 0, isOpen: false, ...more }) as Circle
export const thingOf = (inside: string, id: string, name = `P-${id}`, facts = 1): Circle => ({ place: `${inside}.t${id}`, inside, what: 'thing', kind: inside.split('.')[0]!, thing: { id, name }, names: null, things: 1, facts, opens: false, isOpen: false }) as Circle
export const lineOf = (from: string, link: string, to: string, facts = 1): Line => ({ from, to, link, facts }) as Line

/** Always the same numbers from 0 to 1. */
export function dice(seed: number): () => number {
  let state = seed
  return () => (state = (state * 48_271) % 2_147_483_647) / 2_147_483_647
}
