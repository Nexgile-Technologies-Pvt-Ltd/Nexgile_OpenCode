/** The outlines of the letters on the made-up pages: three kinds of print, twelve hands and a few Chinese signs. LICENCES.md says from which fonts they are. */
import { gunzipSync } from 'node:zlib'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const HANDS = ['hand-1', 'hand-2', 'hand-3', 'hand-4', 'hand-5', 'hand-6', 'hand-7', 'hand-8', 'hand-9', 'hand-10', 'hand-11', 'hand-12'] as const
export type Letters = 'sans' | 'serif' | 'mono' | 'signs' | (typeof HANDS)[number]
/** How wide a letter is, and its outline: 500 to the em, from the line on which it stands. */
type Outlines = Readonly<Record<string, readonly [number, string]>>

let all: Record<Letters, { letters: Outlines }> | null = null
export const lettersOf = (name: Letters): Outlines =>
  (all ??= JSON.parse(new TextDecoder().decode(gunzipSync(readFileSync(fileURLToPath(new URL('./letters.json.gz', import.meta.url)))))) as Record<Letters, { letters: Outlines }>)[name].letters
