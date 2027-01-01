/**
 * What a check of a ready connection asks (`Doors` of `@nexgile/agent-connectors/proof`, RDY-3), as calls of a connector, and what the connector says as an
 * answer to the check. It calls nobody: whoever starts the check says how each call goes out. The command has a connector of its own
 * (`scripts/connection-prove`), and in the Runtime every call goes through the gateway (`gateway/of-check.ts`).
 */
import { createHash } from 'node:crypto'
import type { Doors, DoorNeeds, Order, Outcome, OwnFile } from '@nexgile/agent-connectors/proof'
import type { JsonObject, SentFile, ToolCall, ToolConnector, ToolOutcome } from '../../contracts/index.ts'
import type { Fetch } from '../../http/index.ts'
import type { AppConnector } from './connector.ts'

const CALL_MS = 60_000
const CHANGE_MS = 120_000
const PIECE = 65_536

/** How the calls of a check go out. */
export interface WayOut {
  read(call: ToolCall, order: Order): ReturnType<ToolConnector['read']>
  write(call: ToolCall, order: Order): ReturnType<ToolConnector['write']>
  shows(call: ToolCall, order: Order): ReturnType<ToolConnector['shows'] & {}>
  findWrite(call: ToolCall, order: Order): ReturnType<ToolConnector['findWrite'] & {}>
  account: AppConnector['account']
  happened: AppConnector['happened']
  choices: AppConnector['choices']
  kinds: AppConnector['kinds']
  fields: AppConnector['fields']
}
export interface Asker {
  areaId: string
  connection: string
  /** Whose account it is, where each person has one of their own. */
  forPerson: string | null
}

/** Tells how long each request took. */
export const timed = (fetch: Fetch, now: () => Date, took: DoorNeeds['took']): Fetch => async (url, init) => {
  const began = now().getTime()
  try {
    return await fetch(url, init)
  } finally {
    took(now().getTime() - began)
  }
}

export function doorsOver(out: WayOut, { areaId, connection, forPerson }: Asker, { app, files }: Pick<DoorNeeds, 'app' | 'files'>): Doors {
  const callOf = ({ action, version, input, limit, attemptId, key, memory, agreed }: Order): ToolCall => ({
    areaId, connection, operation: { app: app.id, action, version, ...(limit !== undefined && { limit }) }, input, outputSchema: null, forPerson, attemptId, key, expectVersion: null,
    timeoutMs: attemptId === null ? CALL_MS : CHANGE_MS, files: sentFiles(files), ...(memory && { memory }), ...(agreed !== undefined && { agreed: agreed as ToolCall['agreed'] & {} }),
  })
  return {
    account: () => out.account(areaId, connection, forPerson),
    read: async (order) => outcomeOf(await out.read(callOf(order), order)),
    write: async (order) => outcomeOf(await out.write(callOf(order), order)),
    shows: async (order) => outcomeOf((await out.shows(callOf(order), order))!),
    look: async (order) => {
      const found = await out.findWrite(callOf(order), order)
      if (found?.kind === 'found') return { kind: 'found', times: found.times, output: found.output }
      if (found?.kind === 'not_known') return { kind: 'not_known', code: found.code }
      return found === null ? { kind: 'not_known', code: 'no_mark' } : { kind: 'not_found', ...(found.kind === 'not_found' && found.goesOn && { goesOn: true as const }) }
    },
    happened: async (order) => {
      // a start works for the whole area, so it never looks with the account of one person
      if (forPerson !== null) return { kind: 'refused', code: 'not_with_this_sign_in', message: 'A start looks with one account for the area, and here each person signs in with an own one.' }
      const asked = await out.happened({ areaId, connection, app: app.id, ...order } as Parameters<WayOut['happened']>[0])
      if (!asked.ok) return { kind: 'refused', code: asked.code, message: asked.message }
      const output: JsonObject = { entries: asked.entries.map(({ output }) => output) }
      if (asked.remember) output.remember = asked.remember
      return { kind: 'done', output }
    },
    choices: async (of, within) => foundOf(await out.choices(areaId, connection, forPerson, { of, within })),
    kinds: async () => foundOf(await out.kinds(areaId, connection, forPerson)),
    fields: async (kind) => foundOf(await out.fields(areaId, connection, forPerson, kind)),
  }
}

const outcomeOf = (outcome: ToolOutcome): Outcome =>
  outcome.kind === 'done'
    ? { kind: 'done', output: outcome.output, files: (outcome.files ?? []).flatMap((file) => ('bytes' in file ? [{ bytes: file.bytes as Uint8Array }] : [])) }
    : { kind: outcome.kind, code: outcome.code, message: outcome.message }
const foundOf = (found: { ok: true; found: unknown } | { ok: false; code: string; message: string }): Outcome =>
  found.ok ? { kind: 'done', output: found.found as never } : { kind: 'refused', code: found.code, message: found.message }

const sentFiles = (files: ReadonlyMap<string, OwnFile>): ReadonlyMap<string, SentFile> =>
  new Map([...files].map(([id, { name, mediaType, data, link }]) => [id, {
    id, name, mediaType, ...(link !== undefined && { link }), size: data.length, digest: createHash('sha256').update(data).digest('hex'),
    async *read() { for (let at = 0; at < data.length; at += PIECE) yield data.subarray(at, at + PIECE) },
  }]))
