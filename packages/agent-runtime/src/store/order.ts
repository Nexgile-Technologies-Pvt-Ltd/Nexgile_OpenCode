/** The order of a list by names, as a person expects it. */
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import { type AdminTx, type AreaTx, partOf } from './internal.ts'

/**
 * By the letters without their marks, and in any case: "Ärzte" stands beside "Arbeit". A database that was made without a language (C.UTF-8, or an
 * image with a small C library) puts it behind "Zoll" by itself. An older character set has no form without marks, and keeps the order that it has.
 */
export const byLetters = (tx: AreaTx | AdminTx, name: SqlFragment): SqlFragment =>
  partOf(tx)`lower(case when getdatabaseencoding() = 'UTF8' then regexp_replace(normalize(${name}, nfkd), '[\\u0300-\\u036F]', '', 'g') else ${name} end)`
