/** What stays open ends when its caller is outside (CTL-4): the event streams of an organisation, for http/bind-routes.ts. */
import type { Principal } from '../../http/context.ts'
import type { AddressLists } from './address-lists.ts'

/** The stream as it is, until a list keeps its caller out: then it ends, and the page that asks again hears why. */
export function untilOutside<T>(body: ReadableStream<T>, lists: Pick<AddressLists, 'onLook' | 'outside'>, principal: Principal, orgId: string): ReadableStream<T> {
  const reader = body.getReader()
  let isOver = false
  let forget = () => {}
  const over = (close?: () => void) => {
    if (isOver) return
    isOver = true
    forget()
    close?.()
  }
  return new ReadableStream<T>({
    start(controller) {
      forget = lists.onLook(() => {
        if (isOver || !lists.outside(principal, orgId)) return
        over(() => controller.close())
        void reader.cancel().catch(() => undefined)
      })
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
