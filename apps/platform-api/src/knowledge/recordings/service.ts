/** `POST /v1/transcribe` of the extract service (DRD-14): a recording comes in, and its lines go out as they are heard. */
import { splitRequest, type WorkerLine } from './protocol.ts'
import { CannotWriteDown, type KnowledgeTranscriber } from './transcriber.ts'

/** An empty line goes out this often: a stretch can take minutes, and a connection on which nothing moves is closed. */
const STILL_HERE_MS = 30_000

const HEADERS = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
const refused = (status: number, error: string) => Response.json({ error }, { status, headers: HEADERS })

export async function answerTranscribe(req: Request, transcriber: KnowledgeTranscriber | null): Promise<Response> {
  if (!transcriber || !(await transcriber.isReady())) {
    await req.body?.cancel().catch(() => undefined)
    return refused(503, 'no_speech_model')
  }
  const body = req.body && (await splitRequest(req.body))
  if (!body) return refused(400, 'validation_failed')
  const stopped = new AbortController()
  const run = transcriber.writeDown(body.recording, body.request, { signal: AbortSignal.any([req.signal, stopped.signal]) })
  const encoder = new TextEncoder()
  let still: ReturnType<typeof setInterval> | undefined
  const lines = new ReadableStream<Uint8Array>({
    start(controller) {
      still = setInterval(() => controller.enqueue(encoder.encode('\n')), STILL_HERE_MS)
    },
    async pull(controller) {
      const say = (line: WorkerLine) => controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`))
      try {
        const next = await run.next()
        if (!next.done) return say({ stretch: next.value })
        say({ speakers: next.value })
      } catch (err) {
        if (!(err instanceof CannotWriteDown)) {
          clearInterval(still)
          throw err // the connection breaks: platform-api tries again
        }
        say({ failed: err.reason })
      }
      clearInterval(still)
      controller.close()
    },
    // platform-api went away
    cancel() {
      clearInterval(still)
      stopped.abort()
    },
  })
  return new Response(lines, { headers: { ...HEADERS, 'content-type': 'application/x-ndjson' } })
}
