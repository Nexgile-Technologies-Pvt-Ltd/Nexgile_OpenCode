import { describe, expect, test } from 'bun:test'
import { encodeWav } from '../../../packages/app-ui/src/renderer/components/app-shell/input/voice-audio.ts'
import { startFakeLlmFront } from '../fake-llm-front.ts'
import { hearTones, MADE_UP_WORDS, type MadeUpLanguage, multipartOf, samplesOfWav, sayInTones, writtenDown } from '../made-up-speech.ts'

const words = (samples: Float32Array, sampleRate: number) => hearTones(samples, sampleRate).map(({ word }) => word)

describe('made-up speech', () => {
  test('every word of every language is heard as itself, at 48,000 and at 16,000 values a second', () => {
    for (const language of Object.keys(MADE_UP_WORDS) as MadeUpLanguage[]) {
      const all = MADE_UP_WORDS[language].map((_, at) => at)
      for (const sampleRate of [48_000, 16_000]) {
        expect(words(sayInTones([[language, ...all]], { sampleRate }), sampleRate)).toEqual([...MADE_UP_WORDS[language]])
      }
    }
  })

  test('nothing is heard in quiet and in noise', () => {
    expect(words(new Float32Array(16_000), 16_000)).toEqual([])
    let seed = 1
    const noise = Float32Array.from({ length: 48_000 }, () => ((seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647 - 0.5) * 0.4)
    expect(words(noise, 16_000)).toEqual([])
  })

  test('a recording goes through 16-bit WAV and keeps its words', () => {
    const wav = samplesOfWav(Buffer.from(encodeWav(sayInTones([['ja', 0, 1, 2]], { sampleRate: 16_000 }), 16_000)))!
    expect(wav.sampleRate).toBe(16_000)
    expect(words(wav.samples, wav.sampleRate)).toEqual(['この', 'コードを', '見て'])
    expect(samplesOfWav(Buffer.from('no sound'))).toBeNull()
  })

  test('the fields and the file of a form', async () => {
    const form = new FormData()
    form.append('language', 'de')
    form.append('keywords[]', 'total.ts')
    form.append('file', new Blob([new Uint8Array([13, 10, 1, 2, 13, 10])]), 'a.wav')
    const request = new Request('http://x', { method: 'POST', body: form })
    const type = request.headers.get('content-type')!
    const read = multipartOf(Buffer.from(await request.arrayBuffer()), type)
    expect(read.fields).toEqual([['language', 'de'], ['keywords[]', 'total.ts']])
    expect([...read.file!]).toEqual([13, 10, 1, 2, 13, 10])
  })

  test('the service of the fake model writes down what was said, is away once for a piece that asks for it, and logs no sound', async () => {
    const front = await startFakeLlmFront({ backendOrigin: 'http://127.0.0.1:9' })
    try {
      const ask = async (samples: Float32Array | string, language?: string) => {
        const form = new FormData()
        form.append('file', new Blob([typeof samples === 'string' ? samples : new Uint8Array(encodeWav(samples, 16_000))]), 'speech.wav')
        form.append('model', 'whisper-1')
        if (language) form.append('language', language)
        const answer = await fetch(`${front.baseUrl}/audio/transcriptions`, { method: 'POST', body: form })
        return { status: answer.status, body: await answer.json() as { text?: string; language?: string; error?: { message: string } } }
      }
      const german = [['de', 0, 1, 2, 3]] as const
      expect(await ask(sayInTones(german, { sampleRate: 16_000 }), 'de')).toEqual({ status: 200, body: { text: writtenDown(german)[0]!, language: 'de' } })
      const away = sayInTones([['fr', 0, 'away', 1]], { sampleRate: 16_000 })
      expect((await ask(away)).status).toBe(503)
      expect(await ask(away)).toEqual({ status: 200, body: { text: 'Regarde le', language: 'fr' } })
      expect(await ask(new Float32Array(16_000), 'hi')).toEqual({ status: 200, body: { text: '', language: 'hi' } })
      expect((await ask('webm')).body.text).toBe('These words were recorded.')
      expect(front.requests).toHaveLength(5)
      expect(front.requests[0]!.body).toEqual({ fields: [['model', 'whisper-1'], ['language', 'de']], seconds: 2.62 })
    } finally {
      await front.close()
    }
  })
})
