/**
 * The speech models themselves (DRD-14), on half a minute of a made-up conversation of two made-up voices
 * (fixtures/meeting.mp3). Skipped where the models are not: `bun run models:fetch-speech` brings them, 733 MB.
 * `infra/api/extract-smoke-test.sh` runs it in the extract service's image, where `NEXGILE_SPEECH_IMAGE=1` makes a missing
 * model a failure.
 */
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { DEFAULT_KNOWLEDGE_CONFIG } from '../../config.ts'
import { devSpeechModelDir, hasSpeechModel } from '../model.ts'
import { processTranscriber } from '../transcriber.ts'
import type { HeardLine } from '../write-down.ts'

const modelDir = process.env.KNOWLEDGE_SPEECH_MODEL_DIR || devSpeechModelDir()
const isHere = hasSpeechModel(modelDir) || process.env.NEXGILE_SPEECH_IMAGE === '1'

describe.skipIf(!isHere)('a recording of two people', () => {
  const c = DEFAULT_KNOWLEDGE_CONFIG
  const transcriber = processTranscriber({
    modelDir,
    threads: c.speechThreads,
    maxRssMb: c.speechMaxRssMb,
    maxBytes: c.recordingMaxBytes,
    maxSeconds: c.recordingMaxMinutes * 60,
    stretchTimeoutMs: 240_000,
  })

  test('says who said what, and when', async () => {
    const run = transcriber.writeDown(Bun.file(join(import.meta.dir, 'fixtures', 'meeting.mp3')).stream(), { from: 0, earlier: [] })
    const lines: HeardLine[] = []
    let next = await run.next()
    for (; !next.done; next = await run.next()) lines.push(...next.value.lines)
    const speakers = next.value
    expect(lines.map((l) => speakers[l.voice])).toEqual(['Speaker 1', 'Speaker 2', 'Speaker 1', 'Speaker 2'])
    const said = lines.map((l) => l.text.toLowerCase())
    expect(said[0]).toContain('how long does a customer have to send something back?')
    expect(said[1]).toMatch(/^(fourteen|14) days,? counted from the day the parcel was delivered/)
    expect(said[2]).toContain('or are there exceptions?')
    expect(said[3]).toMatch(/open(ed)? software cannot be returned at all/)
    for (const [i, start] of [0.4, 5.9, 15.5, 19.8].entries()) expect(Math.abs(lines[i]!.start - start)).toBeLessThan(1)
  }, 300_000)
})
