/** Draws a diagram beside the work of the Runtime (TLK-1): a text of a model decides how much there is to draw, and it is ended when it takes too long. */
import { SHEET_LIMITS } from '@nexgile/agent-spec/sheets'
import { fileURLToPath } from 'node:url'
import { type OwnProcessOptions, ownProcess } from '../own-process/index.ts'
import type { DrawnDiagram } from './draw.ts'

const MOST_MS = 15_000
const MOST_MEMORY = 768 * 1024 * 1024
const CHILD = fileURLToPath(new URL('./diagram-child.ts', import.meta.url))

export type DrawsDiagrams = (text: string, signal?: AbortSignal) => Promise<DrawnDiagram>

export function createDiagrams({ child = CHILD, atOnce = 2, mostMs = MOST_MS, mostMemory = MOST_MEMORY, ...options }: Partial<OwnProcessOptions> = {}): DrawsDiagrams {
  const drawings = ownProcess({ child, atOnce, mostMs, mostMemory, ...options })
  return async (text, signal) => {
    if (text.length > SHEET_LIMITS.diagram) return { problem: `The text of a diagram has at most ${SHEET_LIMITS.diagram} letters, and this one has ${text.length}.` }
    const answer = await drawings.run(new TextEncoder().encode(text), { ...(signal && { signal }) })
    if (!answer.ok) return { problem: 'It is too large to be drawn. Make several smaller ones of it.' }
    const drawn = JSON.parse(answer.said) as DrawnDiagram
    return 'drawn' in drawn && Buffer.byteLength(drawn.drawn) > SHEET_LIMITS.bytes ? { problem: 'It is too large to be drawn. Make several smaller ones of it.' } : drawn
  }
}

/** For the whole program, so that not too many are drawn at the same time. */
export const drawDiagram: DrawsDiagrams = createDiagrams()
