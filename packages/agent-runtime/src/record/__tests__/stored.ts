/** The stored examples: rows as an installation has them, with keys that are made from a sentence and protect nothing. */
import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { Actor, Json } from '../../contracts/index.ts'
import type { RuntimeKeys } from '../case-keys.ts'
import { jsonDigest } from '../digest.ts'
import { EVENT_FORMS } from '../event-schemas.ts'

export interface StoredEvent {
  number: number
  key: string
  at: string
  actor: Actor
  type: string
  v: number
  details: Json
  private: string | null
  previousDigest: string | null
  digest: string
}

const bytesOf = (sentence: string): Uint8Array => createHash('sha256').update(sentence).digest()

export const STORED_SCOPE = { areaId: 'finance', runId: 'run-of-the-examples', caseId: 'case-of-the-examples', releaseDigest: 'a'.repeat(64) }
export const STORED_CASE_KEY = bytesOf('the key of the case of the stored examples')
export const storedKeys = (): RuntimeKeys => ({ current: 'examples', keys: new Map([['examples', bytesOf('the key of the Runtime of the stored examples')]]) })

export async function readStored(file: string): Promise<{ wrappedCaseKey: string; events: StoredEvent[] } | null> {
  const text = Bun.file(file)
  return (await text.exists()) ? ((await text.json()) as { wrappedCaseKey: string; events: StoredEvent[] }) : null
}

/** Of the form of each version of an event, by `run.started v2`: another field or another word in it gives another digest. */
export const formDigests = (): Record<string, string> =>
  Object.fromEntries(Object.entries(EVENT_FORMS).flatMap(([type, versions]: [string, Readonly<Record<string, z.ZodType>>]) => Object.entries(versions).map(([v, form]) => [`${type} v${v}`, jsonDigest(z.toJSONSchema(form, { unrepresentable: 'any' }) as Json)])))
