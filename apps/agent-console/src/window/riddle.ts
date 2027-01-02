/**
 * The riddle of the Runtime (`packages/agent-runtime/src/public-agents/riddle.ts`): a number behind a text with which its SHA-256 begins with so
 * many zeros. The browser's own SHA-256 is not there in a page of a website with only http around it, and one call of it for each number would take longer
 * than to count here.
 */
import { FIRST, mix } from '../ui/sha256.ts'

/** The digest of a text of the letters of ASCII, as eight numbers of 32 bits. */
export function sha256(text: string): Int32Array {
  const blocks = new Int32Array(((text.length + 8) >> 6 << 4) + 16)
  for (let i = 0; i < text.length; i++) blocks[i >> 2] = blocks[i >> 2]! | text.charCodeAt(i) << (24 - i % 4 * 8)
  blocks[text.length >> 2] = blocks[text.length >> 2]! | 0x80 << (24 - text.length % 4 * 8)
  blocks[blocks.length - 1] = text.length * 8
  const state = Int32Array.from(FIRST)
  for (let at = 0; at < blocks.length; at += 16) mix(state, blocks, at)
  return state
}

const zerosOf = (digest: Int32Array): number => {
  let zeros = 0
  for (const word of digest) {
    zeros += Math.clz32(word)
    if (word !== 0) break
  }
  return zeros
}

/** It counts for 12 ms at a time, so that the page answers to every key and every touch in between. */
export async function solve({ text, bits }: { text: string; bits: number }): Promise<{ text: string; answer: string }> {
  for (let n = 0; ; ) {
    const until = performance.now() + 12
    while (performance.now() < until) {
      for (let some = 0; some < 200; some++, n++) if (zerosOf(sha256(`${text}:${n.toString(36)}`)) >= bits) return { text, answer: n.toString(36) }
    }
    await new Promise((done) => setTimeout(done))
  }
}
