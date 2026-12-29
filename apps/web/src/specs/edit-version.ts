/**
 * Two people change the same thing: which version a form sends (cutover, transition steps, closing the old system, rules of
 * compared results, retiring a feature, parity plans, products that become one).
 *
 * The page behind an open form goes on: it reads what somebody else saved, and the form's row is then the newest one. A form
 * that sends that row's version is never refused, so it would write over the other person's words without a sign.
 */
import { useRef, useState } from 'react'

/** The words of a value; a set has no order. */
const wordsOf = (value: unknown): string => JSON.stringify(value, (_, one: unknown) => (one instanceof Set ? [...one].sort() : one instanceof Map ? [...one].sort() : one)) ?? ''

/** While a form was open, somebody else changed one of the fields that this person changes too (`body`), to something else. */
export function bothChanged(was: object, live: object, body: object): boolean {
  const at = (of: object, field: string) => wordsOf((of as Record<string, unknown>)[field])
  return Object.keys(body).some((field) => field in was && at(live, field) !== at(was, field) && at(live, field) !== at(body, field))
}

/** What a form that sends every field sends: this person's own changes, and in the other fields what is there now. */
export function withTheirs<T extends object>(was: T, live: T, now: T): T {
  const same = (field: keyof T) => wordsOf(now[field]) === wordsOf(was[field])
  return Object.fromEntries((Object.keys(now) as (keyof T)[]).map((field) => [field, same(field) ? live[field] : now[field]])) as T
}

/** The same for a list whose order says nothing: what is there now, without what this person took out and with what they put in. */
export function listWithTheirs(was: readonly string[], live: readonly string[], now: readonly string[]): string[] {
  return [...live.filter((one) => now.includes(one) || !was.includes(one)), ...now.filter((one) => !was.includes(one) && !live.includes(one))]
}

/** The same for a text whose lines are one thing each. A line that both changed stands there twice: as each of them wrote it. */
export const linesWithTheirs = (was: string, live: string, now: string): string => listWithTheirs(was.split('\n'), live.split('\n'), now.split('\n')).join('\n')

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

/** The fields that this person changed while somebody else changed them too, to something else than it is now. */
export function fieldsOfBoth<T extends object>(was: T, live: T, now: T): (keyof T)[] {
  return (Object.keys(now) as (keyof T)[]).filter((field) => bothChanged({ [field]: was[field] }, { [field]: live[field] }, { [field]: now[field] }) && wordsOf(now[field]) !== wordsOf(was[field]))
}

/**
 * The fields of an open form whose row goes on: what somebody else saves comes into the fields that this person left as they were, so the
 * form can send the version of the newest row. `theirs`: the fields that both changed, with what stands there now; the form shows them
 * (`BothChanged`), and saving it replaces them. `read` gives the fields as the form has them.
 */
export function useLiveForm<Row, Fields extends object>(row: Row, read: (row: Row) => Fields) {
  const [seen, setSeen] = useState({ row, both: [] as (keyof Fields)[], isChanged: false })
  const [values, setValues] = useState(() => read(row))
  const live = read(row)
  if (seen.row !== row) {
    const was = read(seen.row)
    const both = new Set([...seen.both, ...fieldsOfBoth(was, live, values)])
    setSeen({ row, both: [...both], isChanged: seen.isChanged || wordsOf(was) !== wordsOf(live) })
    setValues(withTheirs(was, live, values))
  }
  const theirs: Partial<Fields> = {}
  for (const field of seen.both) if (wordsOf(values[field]) !== wordsOf(live[field])) theirs[field] = live[field]
  return {
    values,
    setValues,
    set: (change: Partial<Fields>) => setValues((now) => ({ ...now, ...change })),
    theirs,
    /** Somebody else changed something in it since the form was opened. */
    isChanged: seen.isChanged,
  }
}
