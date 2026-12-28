/**
 * A page as a picture for somebody who looks at it: a person in the Console, or a model that can see. It is drawn in a process of its own, as a page
 * is read (`page-reader.ts`), and written anew: nothing but its dots goes along.
 */
import { fileURLToPath } from 'node:url'
import type { Shown } from '@nexgile/text-recognition'
import { ownProcess } from '../own-process/index.ts'
import type { PageForm } from './draw.ts'
import type { CountOrder, ShowOrder } from './show-child.ts'

/** A page takes half a second, and one of 80 million dots four. */
const AT_ONCE = 2
const MOST_MS = 30_000
const MOST_MEMORY = 1024 * 1024 * 1024
const CHILD = fileURLToPath(new URL('./show-child.ts', import.meta.url))

export type ShownPage = ({ ok: true } & Shown) | { ok: false; why: 'too_much' | 'no_room' | 'broken' }

export interface PageShower {
  /** Rejects only when the signal ends it. */
  show(bytes: Uint8Array, order: ShowOrder, signal?: AbortSignal): Promise<ShownPage>
  /** How many pages the file has. Null when it cannot be opened. */
  count(bytes: Uint8Array, form: PageForm, signal?: AbortSignal): Promise<number | null>
}

export function createPageShower({ mostMs = MOST_MS, mostMemory = MOST_MEMORY, child = CHILD }: { mostMs?: number; mostMemory?: number; child?: string } = {}): PageShower {
  const showers = ownProcess({ child, atOnce: AT_ONCE, mostMs, mostMemory })
  return {
    async show(bytes, order, signal) {
      const answer = await showers.run(bytes, { args: [JSON.stringify(order)], ...(signal && { signal }) })
      if (!answer.ok) return answer
      const { base64, width, height } = JSON.parse(answer.said) as { base64: string; width: number; height: number }
      return { ok: true, bytes: new Uint8Array(Buffer.from(base64, 'base64')), width, height }
    },
    async count(bytes, form, signal) {
      const answer = await showers.run(bytes, { args: [JSON.stringify({ count: form } satisfies CountOrder)], ...(signal && { signal }) })
      return answer.ok ? Number(answer.said) : null
    },
  }
}
