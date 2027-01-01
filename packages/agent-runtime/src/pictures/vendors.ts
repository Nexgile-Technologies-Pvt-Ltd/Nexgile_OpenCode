/**
 * Asks a model of a vendor for pictures, over the network of the Runtime. Read on 29 December 2026:
 *
 * - OpenAI, and servers that make pictures in the same way: https://developers.openai.com/api/reference/resources/images/methods/generate.md . `POST /images/generations`
 *   takes `model`, `prompt`, `n`, `size` and `quality`, and answers with `data`, each picture as `b64_json`, and with the tokens in `usage`. A field that is
 *   left out is one that no such server can refuse, so nothing is said of the format: it is PNG
 * - Google: https://ai.google.dev/gemini-api/docs/generate-content/image-generation , on Vertex as `generateContent`. `imageConfig` has the shape of the picture,
 *   and the picture stands in the answer as `inlineData`. One question gives one picture
 */
import { startOf } from '@nexgile/agent-spec/cut'
import type { ModelUsage } from '../contracts/index.ts'
import { addressOf, vertexPath } from '../models/kinds.ts'
import { vertexRepair } from '../models/repair.ts'
import type { ConnectionSettings, ModelChoice } from '../models/settings.ts'
import { askVendor, bearerOf, countOf, listOf, loose, placeOf, type VendorTools } from '../search/vendor-calls.ts'
import { VectorProblem } from '../search/vectors.ts'

export const PICTURE_SIZES = ['square', 'wide', 'tall'] as const
export type PictureSize = (typeof PICTURE_SIZES)[number]
/** What each vendor calls them. Every model of the two makes these. */
export const DOTS: Readonly<Record<PictureSize, { width: number; height: number; ratio: string }>> = {
  square: { width: 1024, height: 1024, ratio: '1:1' },
  wide: { width: 1536, height: 1024, ratio: '3:2' },
  tall: { width: 1024, height: 1536, ratio: '2:3' },
}

export interface PicturesAsked {
  words: string
  size: PictureSize
  number: number
}
export interface PicturesOfVendor {
  /** As they came. Fewer than asked for, when the vendor said no to some of them. */
  pictures: Uint8Array[]
  usage: ModelUsage
  /** As the vendor names the model in its answer. */
  version: string | null
}

/** `roleProblem` lets no other kind have the role. */
export type PictureConnection = Extract<ConnectionSettings, { kind: 'openai-compatible' | 'google-vertex' }>
export const canMakePictures = (connection: ConnectionSettings): connection is PictureConnection => connection.kind === 'openai-compatible' || connection.kind === 'google-vertex'

/** A picture with much in it takes a vendor up to two minutes, and nothing comes before it is ready. */
const WITHIN_MS = 240_000

export function askForPictures(name: string, connection: PictureConnection, choice: ModelChoice, tools: VendorTools, asked: PicturesAsked, signal: AbortSignal): Promise<PicturesOfVendor> {
  return connection.kind === 'openai-compatible' ? likeOpenAi(name, connection, choice, tools, asked, signal) : ofGoogle(name, connection, choice, tools, asked, signal)
}

const versionOf = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? startOf(value, 200) : null)

/** The words with which OpenAI says it, and before 2026 `content_policy_violation`. */
const REFUSED_BY_OPENAI = /"code"\s*:\s*"(?:moderation_blocked|content_policy_violation|content_filter)"/

async function likeOpenAi(name: string, connection: Extract<PictureConnection, { kind: 'openai-compatible' }>, choice: ModelChoice, tools: VendorTools, { words, size, number }: PicturesAsked, outer: AbortSignal): Promise<PicturesOfVendor> {
  const place = placeOf(name, choice)
  const { width, height } = DOTS[size]
  const quality = choice.pictures?.quality
  const { answer } = await askVendor({
    place, tools, outer, withinMs: WITHIN_MS,
    request: async () => ({
      address: `${addressOf(connection)}/images/generations`, headers: await bearerOf(connection, tools),
      body: JSON.stringify({ model: choice.model, prompt: words, n: number, size: `${width}x${height}`, ...(quality !== undefined && { quality }) }),
      isRefusal: (status, text) => status === 400 && REFUSED_BY_OPENAI.test(text),
    }),
  })
  const { data, usage: said, model } = loose(answer)
  const pictures = listOf(data).slice(0, number).map((one) => bytesOf(loose(one).b64_json, place))
  if (pictures.length === 0) throw new VectorProblem('bad_answer', `The answer of ${place} has no picture in it.`)
  const { input_tokens: input, output_tokens: output } = loose(said)
  return { pictures, usage: usageOf(input, output), version: versionOf(model) }
}

/** Why Google gives no picture, as the end of an answer or before it began: https://ai.google.dev/api/generate-content#FinishReason */
const REFUSED_BY_GOOGLE = /SAFETY|PROHIBITED|BLOCKLIST|SPII|RECITATION/

async function ofGoogle(name: string, connection: Extract<PictureConnection, { kind: 'google-vertex' }>, choice: ModelChoice, tools: VendorTools, { words, size, number }: PicturesAsked, outer: AbortSignal): Promise<PicturesOfVendor> {
  const place = placeOf(name, choice)
  const path = vertexPath(connection.project, connection.location, choice.model)
  const one = async (signal: AbortSignal): Promise<PicturesOfVendor> => {
    const { answer } = await askVendor({
      place, tools, outer: signal, withinMs: WITHIN_MS,
      request: async (within) => {
        const account = connection.access === 'machine' ? null : await tools.secrets.read(connection.access.serviceAccount)
        return {
          address: `${addressOf(connection)}/v1/${path}:generateContent`, headers: { authorization: `Bearer ${await tools.google.token(account, within)}` },
          body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: words }] }], generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: DOTS[size].ratio, imageSize: '1K' } } }),
          repair: vertexRepair(name, connection, choice.model, null),
        }
      },
    })
    const { candidates, promptFeedback, usageMetadata, modelVersion } = loose(answer)
    const [first] = listOf(candidates).map(loose)
    // a model that thinks shows the drafts too, and the last picture is the one
    const parts = listOf(loose(first?.content).parts).map(loose).filter((part) => part.thought !== true && part.inlineData !== undefined)
    const { promptTokenCount: input, candidatesTokenCount: output, thoughtsTokenCount: thought } = loose(usageMetadata)
    const usage = usageOf(input, (countOf(output) ?? 0) + (countOf(thought) ?? 0))
    const last = parts.at(-1)
    if (last) return { pictures: [bytesOf(loose(last.inlineData).data, place)], usage, version: versionOf(modelVersion) }
    const why = `${String(first?.finishReason ?? '')} ${String(loose(promptFeedback).blockReason ?? '')}`
    if (REFUSED_BY_GOOGLE.test(why)) throw new VectorProblem('refused', `${place[0]!.toUpperCase()}${place.slice(1)} refused the request by its own rules.`)
    throw new VectorProblem('bad_answer', `The answer of ${place} has no picture in it.`)
  }
  const ended = new AbortController()
  const signal = AbortSignal.any([outer, ended.signal])
  const all = await Promise.allSettled(Array.from({ length: number }, () => one(signal).catch((error: unknown) => {
    // the others would only cost money
    if (!(error instanceof VectorProblem && error.code === 'refused')) ended.abort(error)
    throw error
  })))
  outer.throwIfAborted()
  const made = all.flatMap((end) => (end.status === 'fulfilled' ? [end.value] : []))
  if (made.length === 0) throw all.map((end) => (end as PromiseRejectedResult).reason as unknown).find((error) => error instanceof VectorProblem) ?? new VectorProblem('away', `There is no connection to ${place}.`)
  return { pictures: made.flatMap(({ pictures }) => pictures), usage: made.map(({ usage }) => usage).reduce((a, b) => ({ ...a, input: a.input + b.input, output: a.output + b.output })), version: made[0]!.version }
}

const usageOf = (input: unknown, output: unknown): ModelUsage => ({ input: countOf(input) ?? 0, output: countOf(output) ?? 0, cacheRead: 0, cacheWrite: 0, estimated: countOf(input) === null && countOf(output) === null })

function bytesOf(value: unknown, place: string): Uint8Array {
  if (typeof value !== 'string') throw new VectorProblem('bad_answer', `What ${place} gave is no picture.`)
  return new Uint8Array(Buffer.from(value, 'base64'))
}
