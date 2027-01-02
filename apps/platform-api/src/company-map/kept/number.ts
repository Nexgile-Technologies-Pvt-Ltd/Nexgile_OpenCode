/**
 * USE-3 (#2467): a page that counts in the SQL of one database, and the number of the company map that says the same (docs/cloud/data-questions.md, "Use the number of the map").
 *
 * Nothing happens by itself: the page says to whoever may change it that the map has such a number, and they try it beside the one that stands there. Only when they take it does the page ask the
 * map from then on. The question is written out of the map, as for a program that asks for a value (numbers/offers.ts), so no model and no person writes one here.
 */
import { Question, wordsOf } from '@nexgile/agent-spec/asked'
import type { OrgTx } from '@nexgile/db'
import type { DataAnswerLook, DataPageNumber, DataPageNumberBody } from '@nexgile/platform-client'
import { DATA_PAGE_LIMITS } from '@nexgile/platform-client'
import type { z } from 'zod'
import type { PageRow } from '../../data-connections/pages.ts'
import { ApiError } from '../../http/errors.ts'
import type { Viewer } from '../access.ts'
import { openMap } from '../across/map.ts'
import { countingEntries } from '../counting.ts'
import { numberAsker } from '../numbers/chosen.ts'
import { isUnit, offersOf, questionFor } from '../numbers/offers.ts'
import { titleOf } from '../store.ts'
import { usedBy } from '../versions/store.ts'

/** The numbers that count today and that the page is about: those that its notes led to or its answer passed by, and those that its title or its question names. The longest name fits best. */
export async function numbersNamed(tx: OrgTx, viewer: Viewer, { id: pageId, title, look, kept }: Pick<PageRow, 'id' | 'title' | 'look' | 'kept'>, now: Date): Promise<DataPageNumber[]> {
  const entries = (await countingEntries(tx, viewer, { now, kinds: ['number'] })).entries.filter(({ missing }) => missing.length === 0)
  if (entries.length === 0) return []
  const known = new Set([...(kept.notTaken?.numbers ?? []).map(({ id }) => id), ...(await usedBy(tx, 'answer', pageId)).flatMap(({ kind, id }) => (kind === 'number' ? [id] : []))])
  const said = new Question([title, look.question])
  const found = entries.flatMap(({ id, content }) => {
    const also = Array.isArray(content.also) ? content.also.filter((word) => typeof word === 'string') : []
    const length = Math.max(0, ...[titleOf(content), ...also].filter((name) => said.has(name)).map((name) => wordsOf(name).length))
    return length > 0 || known.has(id) ? [{ id, title: titleOf(content).slice(0, 300), isKnown: known.has(id), length }] : []
  })
  return found.toSorted((a, b) => Number(b.isKnown) - Number(a.isKnown) || b.length - a.length || (a.id < b.id ? -1 : 1)).slice(0, DATA_PAGE_LIMITS.numbers).map(({ id, title: name }) => ({ id, title: name }))
}

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path: `body.${path}`, message }] })

/** The question for a number, with what is said about its rows. Throws what of it is not possible, before any source is asked. */
export async function questionOfNumber(tx: OrgTx, userId: string, { number, during, by }: Pick<z.output<typeof DataPageNumberBody>, 'number' | 'during' | 'by'>, now: Date): Promise<{ statement: string; look: DataAnswerLook }> {
  const who = await numberAsker(tx, userId)
  if (!who) throw new ApiError('forbidden')
  const offer = offersOf(await openMap(tx, who, now)).get(number)
  if (!offer) throw invalid('number', 'is no number that counts in the company map and that you may ask')
  const isTime = by !== null && isUnit(by)
  if (offer.noDays !== null && (during !== null || isTime)) throw invalid(during !== null ? 'during' : 'by', `does not fit this number. ${offer.noDays}`)
  const split = by === null || isTime ? null : offer.splits.find((one) => one.by === by)
  if (split === undefined) throw invalid('by', `is no field by which "${offer.title}" can be split`)
  // everybody who may ask the sources sees the page, and a line for each customer is none for a page
  if (split?.isPrivate) throw invalid('by', 'would give a line for each single thing or person. Choose a field that many of them share, such as a region')
  // the field can be called like the number itself
  const field = by === null ? null : by.slice(by.indexOf('.') + 1)
  const label = field === offer.name ? `${field}_of` : field
  return {
    statement: questionFor(offer, { from: null, to: null, during, by: by === null ? [] : [by], ...(label !== null && { called: [label] }) }),
    look: {
      question: offer.title.slice(0, 300), unit: null, period: null, dataUntil: null, why: null, valueColumn: offer.name, labelColumn: label, seriesColumn: null, row: split ? 'all' : 'last', checkColumn: null, checkedHow: null, because: null,
    },
  }
}
