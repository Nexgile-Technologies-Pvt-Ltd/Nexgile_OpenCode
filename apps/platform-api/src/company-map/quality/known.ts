/** PRV-2 (#2477): the answer that somebody knows, as a question is held against it: what they wrote down, or a kept answer that is counted again at this moment. */
import { exactOf } from '@nexgile/agent-ontology/questions'
import { type DataAnswerCard, type DataNoAnswer, KnownNumber, MAP_QUALITY_LIMITS, type MapKnownAnswer } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { askForAnswer } from '../../data-connections/answers.ts'
import type { DataEnv } from '../../data-connections/env.ts'
import { pageById } from '../../data-connections/pages.ts'
import type { Plan } from '../ask/store.ts'
import { askMapForAnswer } from '../ask/with-map.ts'

/** Somebody who may ask, as the questions to a database take them. */
export interface Asker { orgId: string; userId: string; manages: boolean; /** A program counts, and nobody waits for it (data-connections/turns.ts). */ isProgram?: boolean }
export type Counted = { card: DataAnswerCard } | { no: DataNoAnswer }

/** Counts once more what was counted before, with the rights of whoever asks now. Nothing of it is kept. */
export async function countAgain(env: DataEnv, { orgId, userId, manages, isProgram = false }: Asker, { connectionId, plan }: { /** Null: through the company map. */ connectionId: string | null; plan: Plan }, signal: AbortSignal): Promise<Counted> {
  if (connectionId === null) {
    const answered = await askMapForAnswer(env, { orgId, userId, manages, isProgram }, { title: plan.look.question, query: plan.statement, checkQuery: plan.checkStatement, look: plan.look, noteIds: plan.noteIds, isCount: plan.isCount, isAgain: true }, signal)
    return 'no' in answered ? { no: answered.no } : { card: answered.card }
  }
  const answered = await askForAnswer(env, { orgId, connectionId, userId, manages, title: plan.look.question, statement: plan.statement, checkStatement: plan.checkStatement, look: plan.look, noteIds: plan.noteIds, isAgain: true, isProgram }, signal)
  return 'no' in answered ? { no: answered.no } : { card: answered.card }
}

/** 42.50 is 42.5, and a number that no one can type is none. */
function asKnown(value: string | null): string | null {
  const exact = value === null ? null : exactOf(value)
  if (!exact || value === null) return null
  const plain = /^-?\d+\.\d+$/.test(value) ? value.replace(/0+$/, '').replace(/\.$/, '') : value
  return KnownNumber.safeParse(plain).success ? plain : null
}
/** With two digits behind the point it is right too: a kept answer gives every digit that its database has, and a question is answered with as many as somebody reads. */
function inShort(value: string): string[] {
  const [, sign, whole, two, next] = /^(-?)(\d+)\.(\d\d)(\d)/.exec(value) ?? []
  if (whole === undefined) return []
  const cents = String(BigInt(whole + two!) + (next! >= '5' ? 1n : 0n)).padStart(3, '0')
  return [`${sign}${cents.slice(0, -2)}.${cents.slice(-2)}`]
}
/** Null: it has no number now, or more rows than can be held against another list. */
export function knownFrom(card: DataAnswerCard): MapKnownAnswer | null {
  if (card.points) {
    const { labels, series, isCut } = card.points
    // of several numbers in a row nobody knows which one is meant
    if (isCut || series.length !== 1 || labels.length === 0 || labels.length > MAP_QUALITY_LIMITS.rows) return null
    const rows = labels.flatMap((label, at) => { const is = asKnown(series[0]!.values[at] ?? null); return is === null ? [] : [{ label: (label ?? '').slice(0, MAP_QUALITY_LIMITS.labelChars), is }] })
    return rows.length === labels.length ? { kind: 'rows', rows, ranked: false } : null
  }
  const is = asKnown(card.value)
  return is === null ? null : { kind: 'number', is, also: inShort(is) }
}

/** The kept answer as it is now. Null: it is gone, it is not open for them, or it has no number. Throws when its source is away. */
export async function knownOfPage(env: DataEnv, asker: Asker, pageId: string, signal: AbortSignal): Promise<MapKnownAnswer | null> {
  const page = await env.db.withOrg(asker.orgId, (tx: OrgTx) => pageById(tx, pageId, { ...asker, map: null }), { name: 'map_quality.page' })
  if (!page?.connection) return null
  const counted = await countAgain(env, asker, { connectionId: page.connection.id, plan: page }, signal)
  if ('no' in counted) {
    if (counted.no.why === 'away') throw new Away()
    return null
  }
  return knownFrom(counted.card)
}
/** A model or a source does not answer at this moment. Asked again later. */
export class Away extends Error {}
