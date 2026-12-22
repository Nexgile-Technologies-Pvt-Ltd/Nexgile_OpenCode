/**
 * The real model (worker.ts), where its files are on the machine (`bun run models:fetch`; the nightly run brings them):
 * passages in 20 languages, a question and its answer in two languages, and texts at the edges.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { processEmbedder } from '../embedder.ts'
import { devModelDir, hasModelFiles } from '../model.ts'
import { MAX_TOKENS } from '../worker-protocol.ts'
import { LANGUAGE_SAMPLES } from './language-samples.ts'

const modelDir = process.env.KNOWLEDGE_EMBED_MODEL_DIR || devModelDir()
const there = hasModelFiles(modelDir)
if (!there) console.log(`[worker.test] the embedding model is not in ${modelDir}: skipping (bun run models:fetch)`)
const embedder = there ? processEmbedder({ modelDir, threads: 2, maxRssMb: 1536 }) : null
afterAll(() => embedder?.close())
const near = (a: Float32Array, b: Float32Array) => a.reduce((sum, x, i) => sum + x * b[i]!, 0)

describe.skipIf(!there)('the model', () => {
  test('gives a vector of length one for a passage in each of 20 languages, near the same sentence in English', async () => {
    expect(Object.keys(LANGUAGE_SAMPLES)).toHaveLength(20)
    const texts = Object.values(LANGUAGE_SAMPLES)
    const vectors = await embedder!.embed('passage', texts.map((t) => t.refund))
    const others = await embedder!.embed('passage', texts.map((t) => t.backup))
    const english = Object.keys(LANGUAGE_SAMPLES).indexOf('English')
    vectors.forEach((v, i) => {
      const name = Object.keys(LANGUAGE_SAMPLES)[i]!
      expect({ name, length: v?.length, size: Math.round(Math.hypot(...v!) * 1000) / 1000 }).toEqual({ name, length: 384, size: 1 })
      expect({ name, nearer: near(v!, vectors[english]!) > near(v!, others[english]!) }).toEqual({ name, nearer: true })
    })
  }, 120_000)

  test('the same text gives the same numbers, and an English question is nearest to the German rule', async () => {
    const [q, again] = await embedder!.embed('question', ['How much money do I get back for meals on a trip?', 'How much money do I get back for meals on a trip?'])
    expect(q).toEqual(again!)
    const rules = await embedder!.embed('passage', ['Reisekosten > Verpflegung\nMahlzeiten werden bis 40 EUR am Tag erstattet.', 'Datensicherung > Aufbewahrung\nSicherungen werden 35 Tage aufbewahrt.', 'Passwords > Length\nA password has at least 14 characters.'])
    const scores = rules.map((r) => near(q!, r!))
    expect(scores.indexOf(Math.max(...scores))).toBe(0)
  }, 60_000)

  test('a text of emoji, one longer than it reads, half a character and a zero give vectors too', async () => {
    const long = '🙂🈂️ '.repeat(1300)
    expect(long.length).toBeGreaterThan(MAX_TOKENS * 4)
    const vectors = await embedder!.embed('passage', [long, 'half \ud83d a character', 'a zero \u0000 in it', '。', '4711'])
    for (const v of vectors) expect(Math.abs(Math.hypot(...v!) - 1)).toBeLessThan(0.001)
  }, 60_000)
})
