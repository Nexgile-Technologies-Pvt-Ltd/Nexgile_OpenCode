/**
 * A model in LinkML, as `schema-automator` writes it, in the short form that is counted (ONT-8). Where the file can be read in two ways,
 * the one that is better for the library is taken.
 */
import { parse } from 'yaml'
import type { End } from './company.ts'
import { placeOf, type DraftedMap } from './count-map.ts'

type Slot = { range?: unknown; identifier?: unknown; key?: unknown } | null
interface Model { classes?: Record<string, { attributes?: Record<string, Slot>; slot_usage?: Record<string, Slot> } | null> }

/** `placeIn`: which table or thing a class stands for. Null: it is none that the company has, and it is counted by its own name. */
export function readLinkml(text: string, placeIn: (name: string) => string | null): DraftedMap {
  const classes = Object.entries((parse(text) as Model | null)?.classes ?? {}).map(([name, own]) => ({ name, at: placeIn(name) ?? `nothing.${name}`, columns: { ...own?.attributes, ...own?.slot_usage } }))
  const keyOf = (one: (typeof classes)[number]) => Object.entries(one.columns).filter(([, slot]) => slot?.identifier === true || slot?.key === true).map(([column]) => column)
  const byName = new Map(classes.map((one) => [one.name, one]))
  return {
    objects: classes.map((one) => ({ at: one.at, key: keyOf(one) })),
    links: classes.flatMap(({ at, columns }) => {
      const links: DraftedMap['links'] = []
      const together = new Map<string, string[]>()
      for (const [column, slot] of Object.entries(columns)) {
        const target = typeof slot?.range === 'string' ? byName.get(slot.range) : undefined
        if (target === undefined) continue
        const key = keyOf(target)
        if (key.length > 0) links.push({ from: { at, columns: [column] }, to: { at: target.at, columns: key } })
        else together.set(target.name, [...(together.get(target.name) ?? []), column])
      }
      // the file cannot say to which column a link goes when the other side has no key of one column. So all columns that go there are one link to the same names
      return [...links, ...[...together].map(([name, names]) => ({ from: { at, columns: names }, to: { at: byName.get(name)!.at, columns: names } }))]
    }),
    rules: [],
    operations: [],
  }
}

/** What several commands of a library found, as one map: each thing once, with the first key that was found for it. */
export function together(maps: readonly DraftedMap[]): DraftedMap {
  const objects = new Map<string, DraftedMap['objects'][number]>()
  const links = new Map<string, DraftedMap['links'][number]>()
  const sayEnd = ({ at, columns }: End) => [placeOf(at), ...columns].join(' ')
  for (const map of maps) {
    for (const one of map.objects) if ((objects.get(placeOf(one.at))?.key.length ?? 0) === 0) objects.set(placeOf(one.at), one)
    for (const one of map.links) links.set(`${sayEnd(one.from)} → ${sayEnd(one.to)}`, one)
  }
  return { objects: [...objects.values()], links: [...links.values()], rules: maps.flatMap(({ rules }) => rules), operations: maps.flatMap(({ operations }) => operations) }
}
