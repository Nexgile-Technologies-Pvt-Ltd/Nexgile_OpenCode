/**
 * How a chat program is connected (DOR-5): the file from which its app is made, the form, and where it has one the page of the chat program that asks
 * whether the app may come in.
 *
 * - **The number.** The app has to know our address before it is there, and the address has the number of the program in it. So a new program has its number
 *   before it is connected: the same one each time that somebody asks, until a program has it. Who knows the address can do nothing with it.
 * - **The page of the chat program.** Its address has a state of ours, `cc.<organisation>.<random>`. The digest of it is kept with the person and with what
 *   they typed, encrypted, for ten minutes. It works once, and only for whoever began it, when they still may do it.
 */
import { createHash, randomBytes } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { ChannelProblem, problemOf, wordOf } from '@nexgile/agent-runtime/chat'
import { CHAT_INSTALLED_PATH, CHAT_PROGRAM_LIMITS as L, type ChatInstallResult, type ConnectChatProgramBody, type ConnectedChatProgram, type InstalledQuery, type PrepareChatProgramBody, type PreparedChatProgram } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { ConnectionCaller } from '../../knowledge/connections/service.ts'
import { packEncrypted, unpackEncrypted } from '../../notifications/email-data.ts'
import { addressOfProgram, type ChatEnv } from './env.ts'
import type { ChatProgramKind, ChatWay, NewProgram } from './kinds.ts'
import { invalid, programJson, record, refusedBy, roomsOf, type Run, seeRooms } from './settings.ts'
import { credentialOf, listPrograms, noteChecked, ProgramTaken, type ProgramRow, saveProgram } from './store.ts'

const INSTALL_LABEL = 'cowork-chat-install'
export const INSTALL_MS = 10 * 60_000
const STATE = /^cc\.([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.[\w-]{43}$/

const redirectOf = (env: Pick<ChatEnv, 'publicUrl'>): string => `${env.publicUrl.replace(/\/+$/, '')}${CHAT_INSTALLED_PATH}`
const hashOf = (state: string): Buffer => createHash('sha256').update(state).digest()

/** The number of the n-th program of a kind, as a UUID (RFC 9562, version 8). */
function numberOf(orgId: string, kind: string, n: number): string {
  const hash = createHash('sha256').update(`cowork-chat-program ${orgId} ${kind} ${n}`).digest()
  hash[6] = (hash[6]! & 0x0f) | 0x80
  hash[8] = (hash[8]! & 0x3f) | 0x80
  return hash.toString('hex', 0, 16).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}
/** The number that the next program of a kind gets. */
function nextNumber(orgId: string, kind: string, all: readonly ProgramRow[]): string {
  for (let n = 1; ; n++) {
    const id = numberOf(orgId, kind, n)
    if (!all.some((one) => one.id === id)) return id
  }
}

function wayOf(env: ChatEnv, body: { kind: string; way: string }): { kind: ChatProgramKind; way: ChatWay } {
  const kind = env.kinds.get(body.kind)
  if (!kind) throw invalid('body.kind', 'is no chat program that can be connected here')
  const way = kind.ways.find((one) => one.way === body.way)
  if (!way) throw invalid('body.way', `is no way to connect ${kind.title}`)
  return { kind, way }
}

/** The number that is meant: that of a program which is there, or the next one. */
async function meant(tx: OrgTx, kind: string, programId: string | undefined): Promise<{ id: string; there: ProgramRow | null; all: ProgramRow[] }> {
  const all = await listPrograms(tx)
  const next = nextNumber(tx.orgId, kind, all)
  if (programId === undefined || programId === next) return { id: next, there: null, all }
  const there = all.find((one) => one.id === programId && one.kind === kind)
  // somebody may have connected one meanwhile, or taken one away
  if (!there) throw new ApiError('conflict', 'The chat programs of the organisation have changed meanwhile. Open the form again.', { details: { reason: 'changed_meanwhile' } })
  return { id: there.id, there, all }
}

export async function prepareProgram(tx: OrgTx, env: ChatEnv, body: PrepareChatProgramBody): Promise<PreparedChatProgram> {
  const { way } = wayOf(env, body)
  const { id, there } = await meant(tx, body.kind, body.programId)
  const address = addressOfProgram(env, id)
  const { at } = env.kindDeps
  return { programId: id, address, ...(way.prepares?.({ programId: id, address, redirect: redirectOf(env), settings: there?.settings ?? null, now: new Date(env.now()), ...(at === undefined ? {} : { at }) }) ?? { file: null, link: null }) }
}

/** What the form says, with what a program that is there has already. */
function fieldsOf(way: ChatWay, given: Record<string, string>, kept: Record<string, string> | null, now: Date): Record<string, string> {
  const fields: Record<string, string> = {}
  for (const name of Object.keys(given)) if (!way.fields.some((one) => one.name === name)) throw invalid(`body.fields.${name}`, 'is no field of this form')
  for (const { name, label } of way.fields) {
    const value = given[name]?.trim() || kept?.[name]
    if (!value) throw invalid(`body.fields.${name}`, `is missing: ${label}`)
    // what is there already was looked at when it was given
    const problem = given[name]?.trim() ? (way.problem?.(name, value, now) ?? null) : null
    if (problem !== null) throw invalid(`body.fields.${name}`, problem)
    fields[name] = value
  }
  return fields
}

const tooMany = () => new ApiError('quota_exceeded', `An organisation can connect ${L.programs} chat programs.`, { details: { limitKey: 'cowork_chat.programs', limit: L.programs } })
const taken = (title: string) =>
  new ApiError('conflict', `This workspace of ${title} is connected already, or the login belongs to another one than before. Open that chat program and give it a new login there.`, { details: { reason: 'other_workspace' } })

/** Writes down what was found, with the channels in which the bot is. */
async function keepProgram(env: ChatEnv, caller: ConnectionCaller, kind: ChatProgramKind, id: string, found: NewProgram, run: Run): Promise<void> {
  const rooms = await roomsOf(kind.open({ id, ...found }, env.kindDeps))
  try {
    await run(async (tx) => {
      const at = new Date(env.now())
      if ((await listPrograms(tx)).filter((one) => one.id !== id).length >= L.programs) throw tooMany()
      const { isNew } = await saveProgram(tx, env.encryptForOrg, { id, kind: kind.kind, ...found, by: caller.userId, at })
      await noteChecked(tx, id, at)
      await seeRooms(tx, id, rooms, at)
      await record(tx, env, caller, 'cowork_chat.program_connected', { type: 'cowork_chat_program', id }, { kind: kind.kind, isNew })
    })
  } catch (error) {
    if (error instanceof ProgramTaken) throw taken(kind.title)
    throw error
  }
}

/** The chat program is asked between two transactions, and nothing is kept of a login that it does not take. */
export async function connectProgram(env: ChatEnv, caller: ConnectionCaller, body: ConnectChatProgramBody, run: Run): Promise<ConnectedChatProgram> {
  const { kind, way } = wayOf(env, body)
  const { id, fields } = await run(async (tx) => {
    const { id, there, all } = await meant(tx, body.kind, body.programId)
    if (!there && all.length >= L.programs) throw tooMany()
    const kept = there && there.settings.way === way.way ? await credentialOf(tx, env.decryptForOrg, id) : null
    return { id, fields: fieldsOf(way, body.fields, kept?.credential ?? null, new Date(env.now())) }
  })
  if (way.install) return { item: null, open: await beginInstall(env, caller, { kind: body.kind, way, id, fields }, run) }
  let found: NewProgram
  try {
    found = await way.connect!(fields, env.kindDeps)
  } catch (error) {
    if (error instanceof ApiError) throw error
    throw refusedBy(kind.title, problemOf(error))
  }
  await keepProgram(env, caller, kind, id, found, run)
  return { item: await run((tx) => programJson(tx, env, id)), open: null }
}

// ── over the page of the chat program ──────────────────────────────────────────────────────────

async function beginInstall(env: ChatEnv, caller: ConnectionCaller, p: { kind: string; way: ChatWay; id: string; fields: Record<string, string> }, run: Run): Promise<string> {
  const state = `cc.${caller.orgId}.${randomBytes(32).toString('base64url')}`
  const id = Bun.randomUUIDv7()
  const at = new Date(env.now())
  await run(async (tx) => {
    // one at a time for each person: whoever begins once more means the last one
    await tx.named('cowork_chat.installs_clean')`delete from cowork_chat_installs where org_id = ${tx.orgId} and (expires_at <= ${at} or user_id = ${caller.userId})`
    const sealed = packEncrypted(await env.encryptForOrg(tx, { label: INSTALL_LABEL, id }, JSON.stringify(p.fields)))
    await tx.named('cowork_chat.install_begin')`
      insert into cowork_chat_installs (id, org_id, user_id, kind, way, program_id, state_hash, credential_encrypted, created_at, expires_at)
      values (${id}, ${tx.orgId}, ${caller.userId}, ${p.kind}, ${p.way.way}, ${p.id}, ${hashOf(state)}, ${sealed}, ${at}, ${new Date(at.getTime() + INSTALL_MS)})`
  })
  const { at: madeUp } = env.kindDeps
  return p.way.install!.page(p.fields, { state, redirect: redirectOf(env), ...(madeUp === undefined ? {} : { at: madeUp }) })
}

interface Begun {
  userId: string
  kind: string
  way: string
  programId: string
  fields: Record<string, string>
}

async function takeInstall(tx: OrgTx, env: ChatEnv, state: string): Promise<Begun | null> {
  const [row] = await tx.named('cowork_chat.install_take')<Omit<Begun, 'fields'> & { id: string; sealed: Uint8Array; isLive: boolean }>`
    delete from cowork_chat_installs where org_id = ${tx.orgId} and state_hash = ${hashOf(state)}
    returning id, user_id as "userId", kind, way, program_id as "programId", credential_encrypted as sealed, expires_at > ${new Date(env.now())} as "isLive"`
  if (!row?.isLive) return null
  const { id, sealed, isLive: _isLive, ...begun } = row
  return { ...begun, fields: JSON.parse(new TextDecoder().decode(await env.decryptForOrg(tx, { label: INSTALL_LABEL, id }, unpackEncrypted(new Uint8Array(sealed))))) as Record<string, string> }
}

export interface InstallEnd {
  result: ChatInstallResult
  /** Null: this person knows no such organisation, and hears nothing of it. */
  orgSlug: string | null
  /** What the chat program said, or a word of ours. */
  word?: string
  programId?: string
}

/** Somebody comes back from the page of the chat program. `runOf`: a transaction of the organisation in which this person's right is looked at. */
export async function finishInstall(env: ChatEnv, userId: string, query: InstalledQuery, runOf: (orgId: string) => { caller: ConnectionCaller; run: Run }): Promise<InstallEnd> {
  const orgId = STATE.exec(query.state ?? '')?.[1]
  if (!orgId || !env.enabled(orgId)) return { result: 'expired', orgSlug: null }
  const { begun, orgSlug } = await env.db.withOrg(orgId, async (tx) => {
    const [own] = await tx.named('cowork_chat.install_org')<{ slug: string }>`select o.slug from organizations o join memberships m on m.org_id = o.id where o.id = ${tx.orgId} and m.user_id = ${userId}`
    return { begun: await takeInstall(tx, env, query.state!), orgSlug: own?.slug ?? null }
  }, { name: 'cowork_chat.install_back' })
  if (!begun) return { result: 'expired', orgSlug }
  const { programId } = begun
  if (begun.userId !== userId || orgSlug === null) return { result: 'not_yours', orgSlug }
  if (query.error !== undefined || !query.code) return query.error === 'access_denied' ? { result: 'denied', orgSlug } : { result: 'refused', orgSlug, word: wordIn(query.error) ?? 'no_code' }
  const kind = env.kinds.get(begun.kind)
  const install = kind?.ways.find((one) => one.way === begun.way)?.install
  if (!kind || !install) return { result: 'expired', orgSlug }
  const { caller, run } = runOf(orgId)
  try {
    await run(async () => undefined)
    const found = await install.finish(begun.fields, { code: query.code, redirect: redirectOf(env) }, env.kindDeps)
    await keepProgram(env, caller, kind, programId, found, run)
    return { result: 'ok', orgSlug, programId }
  } catch (error) {
    if (error instanceof ChannelProblem) return { result: 'refused', orgSlug, word: wordOf(error) }
    if (!(error instanceof ApiError)) throw error
    if (error.code === 'forbidden' || error.code === 'not_found') return { result: 'not_yours', orgSlug }
    return { result: 'refused', orgSlug, word: (error.details as { reason?: string; limitKey?: string } | undefined)?.reason ?? (error.code === 'quota_exceeded' ? 'too_many' : error.code) }
  }
}

/** A word of an address is shown, so it is one that a program would say. */
const wordIn = (word: string | undefined): string | null => (word !== undefined && /^[a-z][a-z0-9_]{0,59}$/.test(word) ? word : null)

