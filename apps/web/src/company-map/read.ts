/** What the entries say that another one names (CMP-4): its sentence has the names that people gave their fields, and its form offers those fields to choose from. */
import { useEffect, useState } from 'react'
import type { MapCalls } from '../studio/ontology/map-calls'
import type { MapKind } from '../studio/ontology/map-entry'
import { keyText } from '../studio/ontology/place'
import { fieldsOf, textOf } from '../studio/ontology/questions/form-parts'

export type Content = Readonly<Record<string, unknown>>
/** By `object/order`. One that is not there, or that this person may not see, is not in it. */
export type ReadEntries = ReadonlyMap<string, Content>
const NOTHING_READ: ReadEntries = new Map()

/** The objects in which a thing lies. */
export const objectsOfThing = (thing: Content): string[] => [...new Set(Object.values(fieldsOf(thing.in)).map((part) => textOf(fieldsOf(part).object)).filter((id) => id !== ''))]

/** `keys`: `object/order`, `thing/customer`. With a thing come the objects in which it lies, because its fields are theirs. What was read before stays until the next answer. */
export function useRead(calls: Pick<MapCalls, 'get'>, keys: readonly string[]): ReadEntries {
  const wanted = [...new Set(keys)].join(' ')
  const [read, setRead] = useState(NOTHING_READ)
  useEffect(() => {
    const names = wanted.split(' ').filter((one) => one !== '')
    if (names.length === 0) return
    const stop = new AbortController()
    const one = async (key: string): Promise<(readonly [string, Content | null])[]> => {
      const at = key.indexOf('/')
      const found = await calls.get({ kind: key.slice(0, at) as MapKind, id: key.slice(at + 1) }, stop.signal).then(({ content, title, names }) => ({ content: { title, ...content } as Content, notThere: new Set(names.filter(({ state }) => state === null).map(keyText)) }), () => null)
      const parts = found !== null && key.startsWith('thing/') ? await Promise.all(objectsOfThing(found.content).filter((id) => !found.notThere.has(`object/${id}`)).map((id) => one(`object/${id}`))) : []
      return [[key, found?.content ?? null], ...parts.flat()]
    }
    void Promise.all(names.map(one)).then((found) => {
      if (stop.signal.aborted) return
      setRead((before) => {
        const all = new Map(before)
        for (const [key, content] of found.flat()) { if (content === null) all.delete(key); else all.set(key, content) }
        return all
      })
    })
    return () => stop.abort()
  }, [calls, wanted])
  return read
}

/** The fields of an object, or of a thing in all its sources: each with the name that the thing has for it, and as the source that leads describes it. */
export function fieldsIn(read: ReadEntries, kind: MapKind, id: string): Content {
  const content = read.get(`${kind}/${id}`)
  if (content === undefined) return {}
  if (kind !== 'thing') return fieldsOf(content.fields)
  const parts = Object.entries(fieldsOf(content.in)).sort(([one], [other]) => Number(other === content.leading) - Number(one === content.leading))
  const all: Record<string, unknown> = {}
  for (const [, part] of parts) {
    const { object, fields: own } = fieldsOf(part)
    for (const [name, field] of Object.entries(fieldsIn(read, 'object', textOf(object)))) {
      const common = nameInThing(fieldsOf(own), name)
      if (common !== null && !Object.hasOwn(all, common)) all[common] = field
    }
  }
  return all
}

/** What the thing calls this field of one of its parts. Null: the thing uses this name for another field of that part. */
export function nameInThing(own: Content, field: string): string | null {
  const common = Object.entries(own).find(([, name]) => name === field)?.[0]
  return common ?? (Object.hasOwn(own, field) ? null : field)
}
