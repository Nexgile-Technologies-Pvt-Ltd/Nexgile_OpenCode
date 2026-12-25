/**
 * Writes the examples that `stored-events.json` lacks: `bun src/record/__tests__/store-examples.ts`. It adds and never changes a
 * line: the stored ones stand for the records that customers have. Run it after a new version of an event got its example.
 */
import { join } from 'node:path'
import { EXAMPLES } from './examples.ts'
import { readStored, storedKeys, STORED_SCOPE, STORED_CASE_KEY, type StoredEvent } from './stored.ts'
import { wrapCaseKey } from '../case-keys.ts'
import { digestOf, jsonDigest, runEventDigest } from '../digest.ts'
import { personalFieldsOf } from '../event-schemas.ts'
import { closePrivate } from '../private-part.ts'
import type { Json, JsonObject } from '../../contracts/index.ts'
import type { ObjectStore } from '../../store/index.ts'

const FILE = join(import.meta.dir, 'stored-events.json')
const stored = await readStored(FILE)
const events: StoredEvent[] = stored?.events ?? []
for (const event of EXAMPLES) {
  if (events.some((kept) => kept.type === event.type && kept.v === event.v)) continue
  const personal = personalFieldsOf(event.type, event.v)
  const fields = Object.entries(event) as Array<[string, Json]>
  const details: JsonObject = Object.fromEntries(fields.filter(([name]) => !personal.includes(name)))
  const hidden: JsonObject = Object.fromEntries(fields.filter(([name]) => personal.includes(name)))
  const number = events.length + 1
  const key = `example-${number}`
  const bytes = personal.length > 0 ? await closePrivate(undefined as unknown as ObjectStore, STORED_SCOPE, key, STORED_CASE_KEY, hidden) : null
  const row = { number, key, at: new Date(Date.UTC(2026, 11, 4, 10, 0, number)), actor: { kind: 'agent' as const, id: 'refund-agent' }, type: event.type, v: event.v, previousDigest: events.at(-1)?.digest ?? null }
  const digest = runEventDigest({ ...STORED_SCOPE, ...row, detailsDigest: jsonDigest(details), privateDigest: bytes && digestOf(bytes) })
  events.push({ ...row, at: row.at.toISOString(), details, private: bytes && Buffer.from(bytes).toString('base64'), digest })
}
const wrappedCaseKey = stored?.wrappedCaseKey ?? Buffer.from(wrapCaseKey(storedKeys(), STORED_SCOPE, STORED_CASE_KEY)).toString('base64')
await Bun.write(FILE, `${JSON.stringify({ wrappedCaseKey, events }, null, 2)}\n`)
