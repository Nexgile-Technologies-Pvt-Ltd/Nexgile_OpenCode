/**
 * The way of the command to the system (RDY-3): a connector of its own, with the account for tests that whoever sits in front of it has signed in with.
 * It is no part of the Runtime, which never loads it: there, only the gateway calls a system, also for a check. The command knows no installation, no
 * area and no database, so there is no approval, no limit and no record here that it could pass by.
 */
import { createHash } from 'node:crypto'
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import type { DoorsOf, Order, Outcome, OwnFile } from '@nexgile/agent-connectors/proof'
import { type AppConnectorOptions, createAppConnector } from '../../packages/agent-runtime/src/connectors/app/index.ts'
import type { HttpConnection } from '../../packages/agent-runtime/src/connectors/http/way.ts'
import type { JsonObject, SentFile, ToolCall, ToolOutcome } from '../../packages/agent-runtime/src/contracts/index.ts'
import type { Fetch } from '../../packages/agent-runtime/src/http/index.ts'

export interface ConnectorDoorsOptions {
  /** With its settings and its secret, as somebody has given them. Null: it is not there any more. */
  connectionOf(): Promise<HttpConnection | null>
  fetch?: Fetch
  now?: () => Date
  /** For a test: the functions of the catalogue by its clock. */
  code?: Pick<AppConnectorOptions, 'functions' | 'prepares' | 'shows'>
}

const AREA = 'check'
const CALL_MS = 60_000
const CHANGE_MS = 120_000
const PIECE = 65_536

/** The check tries all that the catalogue offers, also what an area has to name by itself (`when_named`): whoever sits here has asked for it. */
export function alsoNamed({ actions, starts = {} }: AppDescription): { actions?: string[]; starts?: string[] } {
  return Object.values(actions).some((one) => one.when_named) ? { actions: Object.keys(actions), starts: Object.keys(starts) } : {}
}

export const connectorDoors = ({ connectionOf, fetch = globalThis.fetch, now = () => new Date(), code }: ConnectorDoorsOptions): DoorsOf => ({ app, files, hears, took }) => {
  let allowed: JsonObject = {}
  // what goes wrong names the connection, and here it is the system
  const connection = app.name
  const connector = createAppConnector({
    apps: { [app.id]: app }, now, hears, ...code,
    connectionOf: async () => {
      const connection = await connectionOf()
      // the check goes only to what it has made itself, or what somebody has named for it: exactly that is allowed, call by call
      return connection && { ...connection, settings: { ...connection.settings, ...alsoNamed(app), only: { ...(connection.settings.only as JsonObject | undefined), ...allowed } } }
    },
    fetch: async (url, init) => {
      const began = now().getTime()
      try {
        return await fetch(url, init)
      } finally {
        took(now().getTime() - began)
      }
    },
  })
  const callOf = ({ action, version, input, limit, attemptId, key, memory, agreed, allowed: values }: Order): ToolCall => {
    allowed = { [action]: values }
    return {
      areaId: AREA, connection, operation: { app: app.id, action, version, ...(limit !== undefined && { limit }) }, input, outputSchema: null, forPerson: null, attemptId, key, expectVersion: null,
      timeoutMs: attemptId === null ? CALL_MS : CHANGE_MS, files: sentFiles(files), ...(memory && { memory }), ...(agreed !== undefined && { agreed: agreed as ToolCall['agreed'] & {} }),
    }
  }
  return {
    account: () => connector.account(AREA, connection, null),
    read: async (order) => outcomeOf(await connector.read(callOf(order))),
    write: async (order) => outcomeOf(await connector.write(callOf(order))),
    shows: async (order) => outcomeOf((await connector.shows!(callOf(order)))!),
    look: async (order) => {
      const found = await connector.findWrite!(callOf(order))
      if (found?.kind === 'found') return { kind: 'found', times: found.times, output: found.output }
      return found?.kind === 'not_known' ? { kind: 'not_known', code: found.code } : { kind: found === null ? 'not_known' : 'not_found', code: 'no_mark' }
    },
    happened: async (order) => {
      const asked = await connector.happened({ areaId: AREA, connection, app: app.id, ...order } as Parameters<typeof connector.happened>[0])
      if (!asked.ok) return { kind: 'refused', code: asked.code, message: asked.message }
      const output: JsonObject = { entries: asked.entries.map(({ output }) => output) }
      if (asked.remember) output.remember = asked.remember
      return { kind: 'done', output }
    },
    choices: async (of, within) => foundOf(await connector.choices(AREA, connection, null, { of, within })),
    kinds: async () => foundOf(await connector.kinds(AREA, connection, null)),
    fields: async (kind) => foundOf(await connector.fields(AREA, connection, null, kind)),
  }
}

const outcomeOf = (outcome: ToolOutcome): Outcome =>
  outcome.kind === 'done'
    ? { kind: 'done', output: outcome.output, files: (outcome.files ?? []).flatMap((file) => ('bytes' in file ? [{ bytes: file.bytes as Uint8Array }] : [])) }
    : { kind: outcome.kind, code: outcome.code, message: outcome.message }
const foundOf = (found: { ok: true; found: unknown } | { ok: false; code: string; message: string }): Outcome =>
  found.ok ? { kind: 'done', output: found.found as never } : { kind: 'refused', code: found.code, message: found.message }

const sentFiles = (files: ReadonlyMap<string, OwnFile>): ReadonlyMap<string, SentFile> =>
  new Map([...files].map(([id, { name, mediaType, data }]) => [id, {
    id, name, mediaType, size: data.length, digest: createHash('sha256').update(data).digest('hex'),
    async *read() { for (let at = 0; at < data.length; at += PIECE) yield data.subarray(at, at + PIECE) },
  }]))
