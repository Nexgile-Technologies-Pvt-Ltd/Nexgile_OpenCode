/**
 * Vendors that make pictures (FIL-6), made up, as they are asked on 29 December 2026: OpenAI under `/v1/images/generations`, and Google as `generateContent`.
 * They refuse what the real ones refuse: a wrong key, a field that they do not know, more pictures than they make at once. `infra/dev/fake-llm.ts` answers in
 * the same way. The pictures are drawn here (`../pictures/stands-in.ts`), and are of nothing.
 */
import { madeUpDrawing } from '../pictures/stands-in.ts'

/** 60 by 90 dots each. */
const SMALL = {
  jpeg: '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABQODxIPDRQSEBIXFRQYHjIhHhwcHj0sLiQySUBMS0dARkVQWnNiUFVtVkVGZIhlbXd7gYKBTmCNl4x9lnN+gXz/2wBDARUXFx4aHjshITt8U0ZTfHx8fH' +
  'x8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHz/wAARCABaADwDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUF' +
  'BAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmq' +
  'KjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAEC' +
  'AxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqK' +
  'mqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDrKKKKQBRRRQAUUUUAFFFFABRRSO6xozscKoyT7UALRVP+1bP/AJ7f+Ot/hR/atn/z2/8A' +
  'HW/wqeZdx8r7Fyiqf9q2f/Pb/wAdb/CnxX9tPII45dznoNpH9KfMu4cr7FmiiimIKhvP+POf/rm38qmqG8/485/+ubfypPYa3OVooorkOoKuaT/yEYvx/kap1c0n/kIxfj/I1Ud0KWzOkooorqOUKh' +
  'vP+POf/rm38qmpk6GW3kjXGWQqM+4pPYa3OSorS/sS5/vxfmf8KP7Euf78X5n/AArn5Jdjo5o9zNq5pP8AyEYvx/kam/sS5/vxfmf8KsWOlz212krtGVXOcE56EelNRdxOSsa1FFFdBzhRRRQAUUUU' +
  'AFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAf/Z',
  webp: 'UklGRpgAAABXRUJQVlA4IIwAAABwBgCdASo8AFoAPxGIuFOsKqWiqr34gYAiCWcAz+SskbUs7TQ7GEU8CKXgqtIROgvDLM0hkVXOS3budbAA/u85jrnqa4robGc0AWqx6CMuFzbn2P2MtdJWADti11' +
  'NEy1gXNfS3km2hHR99ssZoAUL02UnNpbtXp0xG5M3JTvXZlE6uil5pfYq+Au4AAA==',
  gif: 'R0lGODdhPABaAIEAAPDw66BuPAAAAAAAACwAAAAAPABaAEAIyQABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaJFgQEyatzIsaNHjRcNfhxJcmPIgiVTfjxJUKVLkyxjypxJs6bNmzhz6tzJs6fPhi+Dzg' +
  'z6cihRlUaPlvzJtKnTp1CjSp1KtarVqxKVpkyqdaXMriS5guUodizIr2Y7lk271izWt3Djyp1Lt67du3jz6t3Lt6/fv4ADC0aZlizawmdjIoapeHHGtmMhg5XclbJWy0oxH9VMlLPQw4s9FwWNeLDp' +
  '06hTq17NurXr1zgDAgA7',
}

/** What the vendor does with a request instead of answering as asked. */
export type OddPicture =
  /** It says no to the words, by its own rules. */
  | 'refuse'
  /** Too many requests, and when to come again. */
  | { busyForSeconds: number }
  | { status: number; text?: string }
  /** The connection breaks before an answer. */
  | 'break'
  /** It never answers. */
  | 'silent'
  /** It makes another shape, and another kind of file. */
  | keyof typeof SMALL
  /** It makes one less than asked for, or says where the picture lies in place of sending it. */
  | 'fewer' | 'address' | 'no_picture'
  | { afterMs: number }

/** A word in square brackets among the words asks for something else: `[refuse]`, `[jpeg]`, `[webp]`, `[fewer]`, `[no_picture]`, or a status such as `[503]`. */
export function oddIn(words: string): OddPicture | null {
  const asked = /\[(refuse|jpeg|webp|fewer|no_picture|\d{3})\]/.exec(words)?.[1]
  return asked === undefined ? null : /^\d/.test(asked) ? { status: Number(asked) } : (asked as 'refuse')
}

export interface AskedForPictures {
  model: string
  words: string
  size: string
  number: number
  quality: string | null
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response => Response.json(body, { status, headers })
const openAiError = (status: number, code: string | null, message: string, headers: Record<string, string> = {}): Response =>
  json({ error: { message, type: status === 400 ? 'invalid_request_error' : 'api_error', param: null, code } }, status, headers)
const googleError = (code: number, status: string, message: string): Response => json({ error: { code, status, message } }, code)
const base64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64')

const OF_OPENAI = new Set(['model', 'prompt', 'n', 'size', 'quality', 'background', 'output_format', 'output_compression', 'moderation', 'partial_images', 'stream', 'user'])

const askedAsOpenAi = (body: Record<string, unknown>): AskedForPictures => {
  const { model = '', prompt = '', n = 1, size = 'auto', quality = null } = body as { model?: string; prompt?: string; n?: number; size?: string; quality?: string | null }
  return { model, words: prompt, size, number: n, quality }
}

/** Answers a request for pictures in the way of OpenAI. `odd`: does something else. `count`: another one gives another picture. */
export async function answerAsOpenAi(body: Record<string, unknown>, odd: OddPicture | null, count: number): Promise<Response> {
  const { model, words, size, number, quality } = askedAsOpenAi(body)
  const unknown = Object.keys(body).find((name) => !OF_OPENAI.has(name))
  if (unknown !== undefined) return openAiError(400, 'unknown_parameter', `Unknown parameter: '${unknown}'.`)
  const dots = /^(\d+)x(\d+)$/.exec(size)
  if (words === '' || !Number.isInteger(number) || number < 1 || number > 10 || !dots) return openAiError(400, 'invalid_value', 'Invalid value.')
  const other = await odds(odd, openAiError)
  if (other) return other
  if (odd === 'refuse') return openAiError(400, 'moderation_blocked', 'Your request was rejected by the safety system.')
  const made = odd === 'no_picture' ? 0 : odd === 'fewer' ? number - 1 : number
  const bytes = (index: number): string => (isSmall(odd) ? SMALL[odd] : base64(madeUpDrawing(Number(dots[1]), Number(dots[2]), `${words} ${count} ${index}`)))
  const data = Array.from({ length: made }, (_, index) => (odd === 'address' ? { url: 'https://pictures.example.test/1.png' } : { b64_json: bytes(index) }))
  const usage = { input_tokens: 40, output_tokens: 1_056 * made, total_tokens: 40 + 1_056 * made, input_tokens_details: { text_tokens: 40, image_tokens: 0 } }
  return json({ created: 1_798_500_000, model: `${model}-2026-11-18`, output_format: 'png', quality: quality ?? 'medium', size, data, usage })
}

interface ToGoogle {
  contents?: Array<{ parts: Array<{ text: string }> }>
  generationConfig?: { responseModalities?: string[]; imageConfig?: { aspectRatio?: string; imageSize?: string } }
}
const askedAsGoogle = (model: string, { contents, generationConfig }: ToGoogle): AskedForPictures =>
  ({ model, words: contents?.[0]?.parts[0]?.text ?? '', size: generationConfig?.imageConfig?.aspectRatio ?? '1:1', number: 1, quality: null })

/** The same in the way of Google. */
async function answerAsGoogle(model: string, body: ToGoogle, odd: OddPicture | null, count: number): Promise<Response> {
  const { words, size: ratio } = askedAsGoogle(model, body)
  const dots = { '1:1': [1024, 1024], '3:2': [1248, 832], '2:3': [832, 1248] }[ratio]
  if (words === '' || !body.generationConfig?.responseModalities?.includes('IMAGE') || !dots) return googleError(400, 'INVALID_ARGUMENT', 'Request contains an invalid argument.')
  const other = await odds(odd, (status, _code, message) => googleError(status, status === 429 ? 'RESOURCE_EXHAUSTED' : 'UNAVAILABLE', message))
  if (other) return other
  const usageMetadata = { promptTokenCount: 40, candidatesTokenCount: odd === 'refuse' ? 0 : 1_120, totalTokenCount: 1_160 }
  if (odd === 'refuse') return json({ candidates: [{ finishReason: count % 2 === 0 ? 'IMAGE_SAFETY' : 'PROHIBITED_CONTENT', index: 0 }], usageMetadata, modelVersion: model })
  const [mimeType, data] = isSmall(odd) ? [`image/${odd}`, SMALL[odd]] : ['image/png', base64(madeUpDrawing(dots[0]!, dots[1]!, `${words} ${count}`))]
  // a model that thinks sends its draft first, also when nothing comes of it
  const draft = { thought: true, inlineData: { mimeType: 'image/jpeg', data: SMALL.jpeg } }
  const parts = odd === 'no_picture' || odd === 'fewer' || odd === 'address' ? [{ text: 'I cannot draw.' }, draft] : [{ text: 'Here it is.' }, draft, { inlineData: { mimeType, data } }]
  return json({ candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP', index: 0 }], usageMetadata, modelVersion: `${model}-001` })
}

const isSmall = (odd: OddPicture | null): odd is keyof typeof SMALL => typeof odd === 'string' && Object.hasOwn(SMALL, odd)

async function odds(odd: OddPicture | null, error: (status: number, code: string | null, message: string, headers?: Record<string, string>) => Response): Promise<Response | null> {
  if (odd === 'silent') return new Promise(() => {})
  if (odd === null || typeof odd === 'string') return null
  if ('busyForSeconds' in odd) return error(429, 'rate_limit_exceeded', 'Rate limit reached.', { 'retry-after': String(odd.busyForSeconds) })
  if ('status' in odd) return error(odd.status, null, odd.text ?? 'The server had an error.')
  await Bun.sleep(odd.afterMs)
  return null
}

export interface PictureVendors {
  /** `http://127.0.0.1:<port>` */
  address: string
  /** All requests that had the right key, the oldest first. */
  asked: AskedForPictures[]
  /** What it does with the next requests, one after the other. Then it answers as asked again. */
  next: OddPicture[]
  /** What it does with every request for which `next` has nothing. */
  always: OddPicture | null
  reset(): void
  close(): Promise<void>
}

export const PICTURE_KEY = 'made-up-key'

export function startPictureVendors({ port = 0 }: { port?: number } = {}): PictureVendors {
  const state = { asked: [] as AskedForPictures[], next: [] as OddPicture[], always: null as OddPicture | null }
  const server = Bun.serve({
    port, hostname: '127.0.0.1', idleTimeout: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url)
      if (pathname === '/token') return json({ access_token: 'made-up-token', expires_in: 3600, token_type: 'Bearer' })
      const google = /\/publishers\/google\/models\/([^/:]+):generateContent$/.exec(pathname)
      if (!google && pathname !== '/v1/images/generations') return new Response('Not Found', { status: 404 })
      if (request.headers.get('authorization') !== `Bearer ${google ? 'made-up-token' : PICTURE_KEY}`) {
        return google ? googleError(401, 'UNAUTHENTICATED', 'Request had invalid authentication credentials.') : openAiError(401, 'invalid_api_key', 'Incorrect API key provided.')
      }
      const body = (await request.json()) as Record<string, unknown>
      if ((google?.[1] ?? body.model) === 'gone') return google ? googleError(404, 'NOT_FOUND', 'Publisher Model was not found.') : openAiError(404, 'model_not_found', 'The model does not exist.')
      const asked = google ? askedAsGoogle(google[1]!, body as ToGoogle) : askedAsOpenAi(body)
      const odd = state.next.shift() ?? state.always ?? oddIn(asked.words)
      const count = state.asked.length
      // it counts from the moment in which it came, also when nobody waits for the end
      state.asked.push(asked)
      if (odd === 'break') return new Response(new ReadableStream({ start: (stream) => stream.error(new Error('The connection broke.')) }), { headers: { 'content-type': 'application/json' } })
      return google ? answerAsGoogle(google[1]!, body as ToGoogle, odd, count) : answerAsOpenAi(body, odd, count)
    },
  })
  return Object.assign(state, {
    address: `http://127.0.0.1:${server.port}`,
    reset: () => void Object.assign(state, { next: [], always: null, asked: [] }),
    close: () => server.stop(true),
  }) as PictureVendors
}
