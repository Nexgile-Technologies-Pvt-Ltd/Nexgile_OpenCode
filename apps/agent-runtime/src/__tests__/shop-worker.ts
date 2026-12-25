/**
 * An action worker as a process of its own, for `worker-load.integration.ts`: the functions of `worker-shop.ts`, whose business system is
 * the folder SHOP_FOLDER, so that all workers have the same one. Each begin is a line in `noted`. While there is a file `slow`, the tax takes
 * three seconds.
 */
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineFunction, type CallContext, startWorker } from '@nexgile/adk/worker'

const { NEXGILE_RUNTIME: address, NEXGILE_ACCESS_KEY: key, SHOP_FOLDER: folder, SHOP_AT_ONCE: atOnce = '4' } = process.env as Record<string, string>
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const note = (name: string, what: string, call: CallContext) => appendFileSync(join(folder!, 'noted'), `${JSON.stringify({ name, what, key: call.key, attempt: call.attempt, pid: process.pid })}\n`)
/** How many cents an order costs is its number: `A-120` costs 120.00 euros. */
const amountOf = (order: string) => `${/\d+/.exec(order)![0]}.00`
const booked = (order: string) => readdirSync(folder!).some((name) => name.startsWith('refund-') && readFileSync(join(folder!, name), 'utf8') === order)

const functions = [
  defineFunction({ name: 'getOrder', version: '1', kind: 'read', input: { order: 'text' }, output: { order: 'text', amount: 'decimal' }, run: ({ order }, call) => (note('getOrder', order, call), { order, amount: amountOf(order) }) }),
  defineFunction({
    name: 'computeTax', version: '1.2', kind: 'read', input: { amount: 'decimal' }, output: { tax: 'decimal' },
    run: async ({ amount }, call) => {
      note('computeTax', amount, call)
      await pause(existsSync(join(folder!, 'slow')) ? 3_000 : 20 + Math.random() * 60)
      return { tax: (Number(amount) / 5).toFixed(2) }
    },
  }),
  defineFunction({
    name: 'getRefund', version: '1', kind: 'read', input: { order: 'text' }, output: { state: 'text' },
    run: ({ order }) => {
      if (order.startsWith('dark-')) throw new Error('The shop does not say it')
      return { state: booked(order) ? 'booked' : 'none' }
    },
  }),
  defineFunction({
    name: 'bookRefund', version: '1', kind: 'action', input: { order: 'text', amount: 'decimal' }, output: { refundId: 'text' },
    run: async ({ order }, call) => {
      note('bookRefund', order, call)
      // its machine is gone before the change, or after it and before anybody hears of it
      if (order.startsWith('early-')) process.kill(process.pid, 'SIGKILL')
      if (existsSync(join(folder!, `refund-${call.key}`))) throw new Error(`${order} is booked`)
      writeFileSync(join(folder!, `refund-${call.key}`), order)
      if (/^(late|dark)-/.test(order)) process.kill(process.pid, 'SIGKILL')
      await pause(20 + Math.random() * 60)
      return { refundId: `R-${order}` }
    },
  }),
]

await startWorker({ address: address!, key: key!, connection: 'shop', functions, atOnce: Number(atOnce) }).ended
