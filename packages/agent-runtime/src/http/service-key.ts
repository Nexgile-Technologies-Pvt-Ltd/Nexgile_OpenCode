/** The key that the Runtime sends to a service of its own, such as the one that makes the sealed boxes. */
import { createHash, timingSafeEqual } from 'node:crypto'

const isSame = (one: string, other: string): boolean => timingSafeEqual(createHash('sha256').update(one).digest(), createHash('sha256').update(other).digest())

/** Whether a request has one of these keys. Two count while a key is changed: the programs of the Runtime get the new one after each other. Null: there is none. */
export const hasOneOf = (keys: ReadonlyArray<string | null>, { headers }: Request): boolean => keys.some((key) => key !== null && isSame(headers.get('authorization') ?? '', `Bearer ${key}`))
