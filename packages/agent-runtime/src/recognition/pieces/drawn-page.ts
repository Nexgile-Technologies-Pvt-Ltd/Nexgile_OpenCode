/** The made-up pages of the measurement, each drawn in a process of its own: it takes a moment in which the Runtime would answer nobody. */
import { fileURLToPath } from 'node:url'
import type { TestPage } from '@nexgile/text-recognition/pieces/test-pages/pages'
import { ownProcess } from '../../own-process/index.ts'

export interface DrawnPage extends Pick<TestPage, 'kind' | 'pieces'> {
  png: Uint8Array
}
/** `everything`: a page beside those of the measurement, with one of each kind on it. Null: this machine has no memory left for it now. */
export type DrawPage = (number: number | 'everything', signal?: AbortSignal) => Promise<DrawnPage | null>

export function drawTestPages(): DrawPage {
  const drawers = ownProcess({ child: fileURLToPath(new URL('./drawn-page-child.ts', import.meta.url)), atOnce: 1, mostMs: 60_000, mostMemory: 1024 * 1024 * 1024 })
  return async (number, signal) => {
    const answer = await drawers.run(new Uint8Array(), { args: [String(number)], ...(signal && { signal }) })
    if (!answer.ok) {
      if (answer.why === 'broken') throw new Error(`The made-up page ${number} could not be drawn.`)
      return null
    }
    const { png, kind, pieces } = JSON.parse(answer.said) as Pick<DrawnPage, 'kind' | 'pieces'> & { png: string }
    return { png: Buffer.from(png, 'base64'), kind, pieces }
  }
}
