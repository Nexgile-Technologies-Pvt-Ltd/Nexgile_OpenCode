/**
 * Two people change the same thing: which version a form sends (cutover, transition steps, closing the old system, rules of
 * compared results, retiring a feature, parity plans, products that become one).
 *
 * The page behind an open form goes on: it reads what somebody else saved, and the form's row is then the newest one. A form
 * that sends that row's version is never refused, so it would write over the other person's words without a sign.
 */
import { useRef, useState } from 'react'

/** While a form was open, somebody else changed one of the fields that this person changes too (`body`), to something else. */
export function bothChanged(was: object, live: object, body: object): boolean {
  const at = (of: object, field: string) => JSON.stringify((of as Record<string, unknown>)[field])
  return Object.keys(body).some((field) => field in was && at(live, field) !== at(was, field) && at(live, field) !== at(body, field))
}

/** What a form that sends every field sends: this person's own changes, and in the other fields what is there now. */
export function withTheirs<T extends object>(was: T, live: T, now: T): T {
  const same = (field: keyof T) => JSON.stringify(now[field]) === JSON.stringify(was[field])
  return Object.fromEntries((Object.keys(now) as (keyof T)[]).map((field) => [field, same(field) ? live[field] : now[field]])) as T
}

/** The same for a list whose order says nothing: what is there now, without what this person took out and with what they put in. */
export function listWithTheirs(was: readonly string[], live: readonly string[], now: readonly string[]): string[] {
  return [...live.filter((one) => now.includes(one) || !was.includes(one)), ...now.filter((one) => !was.includes(one) && !live.includes(one))]
}

/**
 * The version a form sends: the live one, so that what the person did not touch stays as somebody else made it. When both
 * changed the same field, the one the form was opened with, once: the server refuses it, and the person decides. `fields`
 * reads a row as the form sends it, where the two have other names for the same thing.
 */
export function useEditVersion<Row extends { version: number }>(opened: Row | undefined, fields: (row: Row) => object = (row) => row) {
  const told = useRef(opened?.version)
  return (was: Row, live: Row, body: object): number => {
    if (told.current === live.version || !bothChanged(fields(was), fields(live), body)) return live.version
    told.current = live.version
    return was.version
  }
}

/** The same for a form about several rows at once: the version each is sent with. A row that is not one of `opened` goes as it is. */
export function useEditVersions<Row extends { id: string; version: number }>(opened: readonly Row[], fields: (row: Row) => object) {
  const [first] = useState(() => new Map(opened.map((row) => [row.id, row])))
  const told = useRef(new Map<string, number>())
  return (live: Row, body: object): number => {
    const was = first.get(live.id)
    if (!was || told.current.get(live.id) === live.version || !bothChanged(fields(was), fields(live), body)) return live.version
    told.current.set(live.id, live.version)
    return was.version
  }
}
