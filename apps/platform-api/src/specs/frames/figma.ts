/**
 * DSI-5 (#1099): the calls to Figma's REST API, through a connection of the kind `figma`
 * (developers.figma.com/docs/rest-api, read on 23 December 2026).
 *
 * | Call | Figma's limits |
 * |---|---|
 * | `GET /v1/files/:key/meta`: name and version of a file | the widest (tier 3) |
 * | `GET /v1/files/:key/nodes`: what frames hold | the tightest (tier 1) |
 * | `GET /v1/images/:key`: addresses of their pictures | the tightest (tier 1) |
 * | `POST`, `PUT`, `DELETE /v2/webhooks` | tier 2 |
 *
 * An account with a seat that only views may do the tightest calls a few times a month, so the file's version is asked
 * first, and frames are read together. When Figma asks for time (429), its `Retry-After` goes on in `BusyProblem`.
 */
import { ConnectionProblem } from '../../knowledge/connections/kinds.ts'
import { TOO_LARGE, type ConnectionSession } from '../../knowledge/connections/session.ts'
import type { SafeResponse } from '../../http/safe-fetch.ts'
import { FIGMA_LIMITS } from '@nexgile/platform-client'
import { imageInfo } from '@nexgile/file-readers/image-info'
import { frameContentOf, isFrame, isReady, type FrameContent } from './content.ts'

/** `file_closed`: the account does not see the file, or there is none; `not_understood`: another answer than Figma documents. */
export class FigmaError extends Error {
  override readonly name = 'FigmaError'
  constructor(readonly code: 'file_closed' | 'not_understood') {
    super(`figma: ${code}`)
  }
}

/** Frames in one call, and the most bytes of its answer: a call that is larger is made again in halves. */
const FRAMES_PER_CALL = 25
const NODES_BYTES = 48 * 1024 * 1024
const READ_TIMEOUT_MS = 60_000
const PICTURES_PER_CALL = 50
/** A picture has twice the pixels of a frame up to this size (on its longer side), so that small letters can be read. */
const TWICE_UP_TO_PX = 2_000

type Json = Record<string, unknown>
const isJson = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)

function answerOf(res: SafeResponse): Json {
  if (res.status === 403 || res.status === 404) throw new FigmaError('file_closed')
  let answer: unknown
  try {
    answer = res.json()
  } catch {
    throw new FigmaError('not_understood')
  }
  if (res.status !== 200 || !isJson(answer)) throw new FigmaError('not_understood')
  return answer
}

const lineOf = (v: unknown, max: number): string => (typeof v === 'string' ? Array.from(v.replace(/[\p{Cc}\s]+/gu, ' ').trim()).slice(0, max).join('') : '')

export interface FigmaFileFacts {
  name: string
  /** It grows with each change of the file. */
  version: string
}

function factsOf(answer: Json): FigmaFileFacts {
  const name = lineOf(answer.name, FIGMA_LIMITS.nameChars)
  const version = lineOf(answer.version, 100)
  if (!name || !version) throw new FigmaError('not_understood')
  return { name, version }
}

export async function askFile(session: ConnectionSession, key: string): Promise<FigmaFileFacts> {
  const answer = answerOf(await session.request(`/v1/files/${encodeURIComponent(key)}/meta`))
  // the page shows the facts below `file`, the published types show them at the top
  return factsOf(isJson(answer.file) ? answer.file : answer)
}

export interface FrameRead {
  content: FrameContent
  ready: boolean
}
/** `gone`: the file has nothing with this id, or nothing that is a frame; `too_large`: its answer is longer than is read. */
export type FrameAnswer = FrameRead | 'gone' | 'too_large'

async function nodes(session: ConnectionSession, key: string, ids: readonly string[], timeoutMs: number): Promise<Map<string, FrameAnswer>> {
  let answer: Json
  try {
    answer = answerOf(await session.request(`/v1/files/${encodeURIComponent(key)}/nodes?ids=${encodeURIComponent(ids.join(','))}`, { timeoutMs, maxBytes: NODES_BYTES }))
  } catch (err) {
    if (!(err instanceof ConnectionProblem && err.detail === TOO_LARGE)) throw err
    if (ids.length === 1) return new Map([[ids[0]!, 'too_large']])
    const half = Math.ceil(ids.length / 2)
    const first = await nodes(session, key, ids.slice(0, half), timeoutMs)
    return new Map([...first, ...(await nodes(session, key, ids.slice(half), timeoutMs))])
  }
  if (!isJson(answer.nodes)) throw new FigmaError('not_understood')
  const found = answer.nodes
  return new Map(
    ids.map((id): [string, FrameAnswer] => {
      const node = isJson(found[id]) ? (found[id] as Json) : null
      return [id, node && isFrame(node.document) ? { content: frameContentOf(node.document, node), ready: isReady(node.document) } : 'gone']
    }),
  )
}

/** What these frames of a file hold now, in as few calls as they fit in. */
export async function readFrames(session: ConnectionSession, key: string, ids: readonly string[], timeoutMs = READ_TIMEOUT_MS): Promise<Map<string, FrameAnswer>> {
  const out = new Map<string, FrameAnswer>()
  for (let i = 0; i < ids.length; i += FRAMES_PER_CALL) for (const [id, frame] of await nodes(session, key, ids.slice(i, i + FRAMES_PER_CALL), timeoutMs)) out.set(id, frame)
  return out
}

export interface WantedPicture {
  id: string
  width: number
  height: number
}

/** The addresses of the pictures, which end after 30 days and are not kept; null for a frame that Figma cannot draw. */
export async function pictureAddresses(session: ConnectionSession, key: string, wanted: readonly WantedPicture[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>()
  const groups = Map.groupBy(wanted, (w) => (Math.max(w.width, w.height) <= TWICE_UP_TO_PX ? 2 : 1))
  for (const [scale, group] of groups) {
    for (let i = 0; i < group.length; i += PICTURES_PER_CALL) {
      const ids = group.slice(i, i + PICTURES_PER_CALL).map((w) => w.id)
      const { images } = answerOf(await session.request(`/v1/images/${encodeURIComponent(key)}?ids=${encodeURIComponent(ids.join(','))}&format=png&scale=${scale}`, { timeoutMs: READ_TIMEOUT_MS }))
      if (!isJson(images)) throw new FigmaError('not_understood')
      for (const id of ids) out.set(id, typeof images[id] === 'string' ? (images[id] as string) : null)
    }
  }
  return out
}

/** The picture at an address of Figma's answer; null when it is no picture, or one that is too large to keep. The token is not sent. */
export async function readPicture(session: ConnectionSession, address: string): Promise<Uint8Array | null> {
  try {
    const res = await session.request(address, { unsigned: true, headers: { accept: 'image/png' }, timeoutMs: READ_TIMEOUT_MS, maxBytes: FIGMA_LIMITS.pictureBytes, maxRedirects: 2 })
    return res.status === 200 && imageInfo(res.body)?.contentType === 'image/png' ? res.body : null
  } catch (err) {
    if (err instanceof ConnectionProblem && err.detail === TOO_LARGE) return null
    throw err
  }
}

const asJson = (method: 'POST' | 'PUT' | 'DELETE', body?: object) => ({ method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })

/** Makes the webhook of a file; null when the account may not (it needs to edit the file). */
export async function makeWebhook(session: ConnectionSession, key: string, hook: { url: string; passcode: string }): Promise<string | null> {
  try {
    const res = await session.request('/v2/webhooks', asJson('POST', { event_type: 'FILE_UPDATE', context: 'file', context_id: key, endpoint: hook.url, passcode: hook.passcode, description: 'Tells Nexgile when the file changes. Made by Nexgile.' }))
    if (res.status !== 200) return null
    return lineOf(answerOf(res).id, 100) || null
  } catch (err) {
    if (err instanceof ConnectionProblem && err.code === 'rights_missing') return null
    // it may be there, with an answer that got lost: a file has room for three, and nobody else would take it away
    const there = await webhookAt(session, key, hook.url).catch(() => null)
    if (there === null) throw err
    return there
  }
}

/** The webhook of a file at this address. Figma tells it only to a token with the scope `webhooks:read`. */
async function webhookAt(session: ConnectionSession, key: string, url: string): Promise<string | null> {
  const res = await session.request(`/v2/webhooks?context=file&context_id=${encodeURIComponent(key)}`)
  const { webhooks } = answerOf(res)
  const found = Array.isArray(webhooks) ? (webhooks as Json[]).find((one) => one?.endpoint === url) : undefined
  return (found && lineOf(found.id, 100)) || null
}

/** Tells Figma the address of a webhook that is there; false when it is not there any more, or not for this account. */
export async function pointWebhook(session: ConnectionSession, id: string, url: string): Promise<boolean> {
  const { status } = await session.request(`/v2/webhooks/${encodeURIComponent(id)}`, asJson('PUT', { endpoint: url }))
  if (status !== 200 && status !== 404) throw new FigmaError('not_understood')
  return status === 200
}

export async function removeWebhook(session: ConnectionSession, id: string): Promise<void> {
  await session.request(`/v2/webhooks/${encodeURIComponent(id)}`, asJson('DELETE'))
}

