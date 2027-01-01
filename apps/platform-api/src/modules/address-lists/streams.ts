/** What stays open ends when its caller may not have it any longer: the event streams of an organisation, for http/bind-routes.ts. */
import type { Principal } from '../../http/context.ts'
import type { AddressLists } from './address-lists.ts'

/** Something that can end a stream: it calls `end` once, and forgets the stream when its answer is called. */
export type StreamEnd = (end: () => void) => () => void

/** CTL-4: an address list keeps the caller out by now. */
export const onceOutside =
  (lists: Pick<AddressLists, 'onLook' | 'outside'>, principal: Principal, orgId: string): StreamEnd =>
  (end) =>
    lists.onLook(() => {
      if (lists.outside(principal, orgId)) end()
    })

/** The stream as it is, until one of these ends it: the page that asks again hears why. */
export function untilEnded<T>(body: ReadableStream<T>, ends: readonly StreamEnd[]): ReadableStream<T> {
  const reader = body.getReader()
  let isOver = false
  const forget: Array<() => void> = []
  const over = (close?: () => void) => {
    if (isOver) return
    isOver = true
    for (const one of forget) one()
    close?.()
  }
  return new ReadableStream<T>({
    start(controller) {
      for (const one of ends) {
        forget.push(
          one(() => {
            if (isOver) return
            over(() => controller.close())
            void reader.cancel().catch(() => undefined)
          }),
        )
      }
    },
    async pull(controller) {
      try {
        const { value, done } = await reader.read()
        if (done) over(() => controller.close())
        else if (!isOver) controller.enqueue(value)
      } catch (err) {
        over()
        throw err
      }
    },
    cancel(reason) {
      over()
      return reader.cancel(reason)
    },
  })
}
