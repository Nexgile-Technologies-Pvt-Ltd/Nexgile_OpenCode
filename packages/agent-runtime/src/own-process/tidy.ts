/**
 * Bun tidies its memory up when it has about doubled, and for that it counts with the memory of the whole machine, also in a container that may have a small part of it. So with
 * thousands of cases at once, a third of what a program had in a container of 1 GB was needed by nobody any more, and a system that ends it for that does not ask. This one looks at what is left.
 */
import { type ContainerMemory, memoryOfContainer } from './memory.ts'

const LOOK_MS = 1_000
/** With less than this part of the container left, it is time. */
const LITTLE_LEFT = 0.35
const HARDLY_ANY_LEFT = 0.15
/** So much the program has grown since the last time. Less is not worth it: then others fill the container. */
const GROWN = 50 * 1024 * 1024
/** Nothing else goes on meanwhile, for up to half a second in a program with much work. So it takes at most this part of the time, and more only when the container is nearly full. */
const REST = 20
const SHORT_REST = 5

export interface TidyOptions {
  tidy(): void
  /** What this program has, in bytes. */
  used?(): number
  memory?(): Promise<ContainerMemory | null>
  lookMs?: number
}

/** Tidies up in time, until what this returns is called. Without a limit for the container there is nothing to do. */
export function tidiesInTime({ tidy, used = () => process.memoryUsage.rss(), memory = memoryOfContainer, lookMs = LOOK_MS }: TidyOptions): () => void {
  let before = 0
  let last = { endedAt: Number.NEGATIVE_INFINITY, tookMs: 0 }
  let isOver = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const look = async (): Promise<void> => {
    const now = await memory().catch(() => null)
    if (now === null || isOver) return
    const left = now.left / now.most
    const rested = performance.now() - last.endedAt >= last.tookMs * (left < HARDLY_ANY_LEFT ? SHORT_REST : REST)
    if (left < LITTLE_LEFT && rested && used() - before >= GROWN) {
      const from = performance.now()
      tidy()
      last = { endedAt: performance.now(), tookMs: performance.now() - from }
      before = used()
    }
    plan()
  }
  const plan = (): void => {
    timer = setTimeout(() => void look(), lookMs)
    timer.unref()
  }
  plan()
  return () => {
    isOver = true
    clearTimeout(timer)
  }
}
