import { LISTENERS, type Events, type Topic } from './events.ts'

export type Work<T extends Topic> = (event: Events[T]) => Promise<void>

export interface Queue {
  send<T extends Topic>(topic: T, event: Events[T]): Promise<void>
  listen<T extends Topic>(topic: T, listener: string, work: Work<T>): void
}

export function checkListener(topic: Topic, listener: string): void {
  if (!LISTENERS[topic].includes(listener)) throw new Error(`${listener} is not on the list of those who listen to ${topic} (events.ts)`)
}

/** For tests: everything is worked on before `settled` returns, in the order in which it was sent. */
export function memoryQueue(): Queue & { settled(): Promise<void>; sent: Array<{ topic: Topic; event: unknown }> } {
  const work = new Map<string, Work<never>>()
  const waiting: Array<() => Promise<void>> = []
  const sent: Array<{ topic: Topic; event: unknown }> = []
  return {
    sent,
    async send(topic, event) {
      sent.push({ topic, event })
      for (const listener of LISTENERS[topic]) {
        const one = work.get(`${topic}:${listener}`)
        if (one) waiting.push(() => one(event as never))
      }
    },
    listen(topic, listener, one) {
      checkListener(topic, listener)
      work.set(`${topic}:${listener}`, one as Work<never>)
    },
    async settled() {
      for (let next = waiting.shift(); next; next = waiting.shift()) await next()
    },
  }
}
