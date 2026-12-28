/**
 * The model in the extract service (LNG-1.2, KNOWLEDGE_EXTRACT_MODE=service): `POST /v1/embed` with the service's token
 * and `{ model, kind, texts }` answers `{ model, vectors }`, each a base64 vector or null, from the service's own
 * `processEmbedder`; its processes and their queues are not the converter's. 409 when the service has another model
 * (while a release replaces one), 503 when it has none now.
 */
import type { KnowledgeConfig } from '../config.ts'
import { EmbedUnavailable, processEmbedder, type EmbedKind, type KnowledgeEmbedder } from '@nexgile/text-vectors/embedder'
import { EMBEDDING_MODEL } from '@nexgile/text-vectors/model'
import { decodeVector, encodeVector } from '@nexgile/text-vectors/worker-protocol'

/** Texts and characters of one request. A passage has at most 4,000 characters (migration 0063), its headings some more. */
export const EMBED_MAX_TEXTS = 64
export const EMBED_MAX_CHARS = 20_000
export const EMBED_MAX_BODY_BYTES = 4 * 1024 * 1024

export interface EmbedAnswer {
  model: string
  vectors: Array<string | null>
}

/** Answers a request whose token was checked. */
export async function answerEmbed(body: unknown, embedder: KnowledgeEmbedder | null, signal: AbortSignal): Promise<{ status: number; body: unknown }> {
  const b = (body ?? {}) as { model?: unknown; kind?: unknown; texts?: unknown }
  const texts = b.texts
  if ((b.kind !== 'question' && b.kind !== 'passage') || !Array.isArray(texts) || texts.length === 0 || texts.length > EMBED_MAX_TEXTS || !texts.every((t) => typeof t === 'string' && t.length > 0 && t.length <= EMBED_MAX_CHARS)) {
    return { status: 400, body: { error: 'invalid_request' } }
  }
  if (!embedder) return { status: 503, body: { error: 'no_model' } }
  if (b.model !== embedder.model) return { status: 409, body: { error: 'other_model', model: embedder.model } }
  try {
    const vectors = await embedder.embed(b.kind, texts as string[], { signal })
    return { status: 200, body: { model: embedder.model, vectors: vectors.map((v) => (v ? encodeVector(v) : null)) } satisfies EmbedAnswer }
  } catch {
    return { status: 503, body: { error: 'unavailable' } }
  }
}

export interface ServiceEmbedderOptions {
  url: string
  token: string
  /** A request for passages is given up after this; a question's caller waits less by itself. */
  timeoutMs?: number
  fetch?: typeof fetch
}

export function serviceEmbedder(options: ServiceEmbedderOptions): KnowledgeEmbedder {
  const endpoint = new URL('/v1/embed', options.url).toString()
  const { id: model, length } = EMBEDDING_MODEL

  async function embed(kind: EmbedKind, texts: readonly string[], opts: { signal?: AbortSignal } = {}): Promise<Array<Float32Array | null>> {
    if (texts.length === 0) return []
    let res: Response
    try {
      res = await (options.fetch ?? fetch)(endpoint, {
        method: 'POST',
        headers: { authorization: `Bearer ${options.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ model, kind, texts }),
        signal: AbortSignal.any([AbortSignal.timeout(options.timeoutMs ?? 180_000), ...(opts.signal ? [opts.signal] : [])]),
      })
    } catch (err) {
      throw new EmbedUnavailable(`the extract service did not answer (${err instanceof Error ? err.name : 'error'})`)
    }
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => undefined)
      throw new EmbedUnavailable(`the extract service answered ${res.status}`)
    }
    const answer = (await res.json().catch(() => null)) as EmbedAnswer | null
    if (answer?.model !== model || !Array.isArray(answer.vectors) || answer.vectors.length !== texts.length) throw new EmbedUnavailable('the extract service answered without vectors')
    return answer.vectors.map((v) => {
      if (v === null) return null
      const vector = decodeVector(v, length)
      if (!vector) throw new EmbedUnavailable('the extract service answered without vectors')
      return vector
    })
  }

  return { model, embed, warm: () => void embed('question', ['?']).catch(() => undefined), close: async () => {} }
}

/** The embedder of the configured place, or null: Knowledge is searched by words. */
export function embedderFor(config: Pick<KnowledgeConfig, 'extractMode' | 'extractUrl' | 'extractToken' | 'embedModelDir' | 'embedThreads' | 'embedMaxRssMb'>): KnowledgeEmbedder | null {
  if (config.extractMode === 'service' && config.extractUrl && config.extractToken) return serviceEmbedder({ url: config.extractUrl, token: config.extractToken })
  if (config.embedModelDir) return processEmbedder({ modelDir: config.embedModelDir, threads: config.embedThreads, maxRssMb: config.embedMaxRssMb })
  return null
}
