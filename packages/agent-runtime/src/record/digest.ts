/**
 * The digest of an event (RTM-8). It covers everything that the event says and the digest of the event before it, so
 * nobody can change, remove or insert one without a break in the chain.
 *
 * Personal data is in it as the digest of its encrypted bytes and not of its text. After the key of the case is
 * destroyed, nobody can find a telephone number by trying all of them against a digest, and the chain still holds.
 *
 * These texts are never changed: the digests of years ago are made from them. A new form gets a new first line.
 */

import { createHash } from 'node:crypto'
import type { Json } from '../contracts/index.ts'
import { canonicalJson } from '../ledger/key.ts'

export const digestOf = (value: string | Uint8Array): string => createHash('sha256').update(value).digest('hex')
export const jsonDigest = (value: Json): string => digestOf(canonicalJson(value))

export interface RunEventFacts {
  areaId: string
  runId: string
  caseId: string
  releaseDigest: string
  number: number
  key: string
  at: Date
  actor: { kind: string; id?: string; calledBy?: string; key?: string }
  type: string
  v: number
  /** `jsonDigest` of the event without its personal fields. */
  detailsDigest: string
  /** `digestOf` the encrypted personal fields. */
  privateDigest: string | null
  previousDigest: string | null
}

export function runEventDigest(event: RunEventFacts): string {
  return digestOf(
    `nexgile.run-event/1\n${canonicalJson({
      area: event.areaId,
      run: event.runId,
      case: event.caseId,
      release: event.releaseDigest,
      number: event.number,
      key: event.key,
      at: event.at.toISOString(),
      actor: event.actor.kind,
      actorId: event.actor.id ?? null,
      // Only when there is one: the events from before teams have a text without it
      ...(event.actor.calledBy !== undefined && { actorCalledBy: event.actor.calledBy }),
      // The same for the access key of an agent of another kit
      ...(event.actor.key !== undefined && { actorKey: event.actor.key }),
      type: event.type,
      v: event.v,
      details: event.detailsDigest,
      private: event.privateDigest,
      previous: event.previousDigest,
    })}`,
  )
}

export interface AreaEventFacts {
  areaId: string
  number: number
  at: Date
  actor: { kind: string; id?: string }
  type: string
  v: number
  details: Json
  previousDigest: string | null
}

export function areaEventDigest(event: AreaEventFacts): string {
  return digestOf(
    `nexgile.area-event/1\n${canonicalJson({
      area: event.areaId,
      number: event.number,
      at: event.at.toISOString(),
      actor: event.actor.kind,
      actorId: event.actor.id ?? null,
      type: event.type,
      v: event.v,
      details: event.details,
      previous: event.previousDigest,
    })}`,
  )
}
