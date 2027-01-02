/**
 * Where a page of a list of Tests goes on (#2538): after the last row of the page before it, which may be gone by then, and not after so many rows.
 * Whoever reads what is untested page by page and answers it has fewer rows before them each time: a page that counted rows left out as many as were
 * answered. A cursor of an earlier release did count them (`skip`), and still goes on where it said.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { ApiError } from '../http/errors.ts'
import { isMoment, momentOf } from '../http/moments.ts'

export interface From<T> {
  after: T | null
  skip: number
}

const START: From<never> = { after: null, skip: 0 }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const write = (text: string): string => Buffer.from(text, 'utf8').toString('base64url')
const badCursor = () => new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })

/** What a cursor says: the place, as this list's own reader finds it, or how many rows an earlier release had shown. */
function read<T>(cursor: string | undefined, placeIn: (text: string) => T | null): From<T> {
  if (!cursor) return START
  const text = Buffer.from(cursor, 'base64url').toString('utf8')
  const counted = /^o\.(\d{1,7})$/.exec(text)?.[1]
  if (counted !== undefined) return { after: null, skip: Number(counted) }
  const after = placeIn(text)
  if (after === null) throw badCursor()
  return { after, skip: 0 }
}

// ---- lists by time ----

/** The moment of a row, for its place; `from`: the columns of the list. */
export interface Placed {
  id: string
  moment: string
}

export const fromMoment = (cursor: string | undefined): From<Placed> =>
  read(cursor, (text) => {
    const [, moment, id] = /^m\.(.+Z)\.(.{36})$/.exec(text) ?? []
    return isMoment(moment) && UUID.test(id!) ? { moment, id: id! } : null
  })

/** SQL: a row's moment, its place in the order with its id, and what comes after a place. */
export const byMoment = (tx: OrgTx, at: SqlFragment, id: SqlFragment, { after }: From<Placed>, way: 'oldest' | 'newest') => ({
  moment: momentOf(tx, at),
  order: way === 'oldest' ? tx.fragment`${at}, ${id}` : tx.fragment`${at} desc, ${id} desc`,
  behind: !after ? tx.fragment`` : way === 'oldest' ? tx.fragment`and (${at}, ${id}) > (${after.moment}::timestamptz, ${after.id}::uuid)` : tx.fragment`and (${at}, ${id}) < (${after.moment}::timestamptz, ${after.id}::uuid)`,
})

export function pageByMoment<Row extends Placed>(rows: readonly Row[], limit: number): { rows: Row[]; nextCursor: string | null } {
  const last = rows[limit - 1]
  return { rows: rows.slice(0, limit), nextCursor: rows.length > limit && last ? write(`m.${last.moment}.${last.id}`) : null }
}

// ---- lists by number, which may stand in groups ----

/** `group`: the one that the last row stands in, null for nobody or where the list has no groups. */
export interface NumberPlace {
  group: string | null
  number: number
}

/** `by`: what the list is grouped by; a cursor of another order says nothing here. `groups`: which there are. */
export const fromNumber = (by: string, groups: readonly string[] | 'people' | null, cursor: string | undefined): From<NumberPlace> =>
  read(cursor, (text) => {
    const [, order, group = '', number] = /^n\.([a-z]+)\.([a-z0-9_-]*)\.(\d{1,9})$/.exec(text) ?? []
    const isThere = groups === null ? group === '' : groups === 'people' ? group === '' || UUID.test(group) : groups.includes(group)
    return order === by && isThere ? { group: group || null, number: Number(number) } : null
  })

export const numberCursor = (by: string, { group, number }: NumberPlace): string => write(`n.${by}.${group ?? ''}.${number}`)

/** SQL: people in the order of their names, nobody last. `id` is the person's. */
export const byPerson = (tx: OrgTx, name: SqlFragment, id: SqlFragment) => tx.fragment`${name} is null, coalesce(lower(${name}), ''), coalesce(${id}, '00000000-0000-0000-0000-000000000000'::uuid)`

/** SQL: where somebody stands in that order, by the name that they have now. */
export const placeOfPerson = (tx: OrgTx, userId: string | null) => byPerson(tx, tx.fragment`(select p.display_name from users p where p.id = ${userId}::uuid)`, tx.fragment`${userId}::uuid`)
