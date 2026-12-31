/** A program of a customer that asks for refunds all day over gRPC, with a client out of the file of the Runtime. What it prints is that of the others (../customers.ts). */
import { existsSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { credentials, loadPackageDefinition, Metadata, status } from '@grpc/grpc-js'
import { loadSync } from '@grpc/proto-loader'

const { nexgile } = loadPackageDefinition(loadSync(process.env.CUSTOMER_PROTO, { longs: Number, defaults: true }))
const { host } = new URL(process.env.NEXGILE_RUNTIME)
const runs = new nexgile.runtime.v1.Runs(host, credentials.createInsecure(), { 'grpc.max_reconnect_backoff_ms': 2_000 })
const who = new Metadata()
who.set('authorization', `Bearer ${process.env.NEXGILE_ACCESS_KEY}`)

/** The words of a `google.protobuf.Struct`. */
const struct = (words) => ({ fields: Object.fromEntries(Object.entries(words).map(([name, stringValue]) => [name, { stringValue }])) })
const ask = (call, request) => new Promise((done, fail) => runs[call](request, who, { deadline: Date.now() + 120_000 }, (error, answer) => (error ? fail(error) : done(answer))))
/** Goes on behind the last event that it has heard, also when the line broke. */
async function* events(run) {
  let after = 0
  for (let left = 60; left > 0; left--) {
    try {
      for await (const event of runs.follow({ area: 'finance', run, after }, who, { deadline: Date.now() + 120_000 })) {
        after = event.number
        yield event
      }
      return
    } catch (error) {
      if (![status.UNAVAILABLE, status.CANCELLED, status.DEADLINE_EXCEEDED].includes(error.code)) throw error
      console.log(`again ${run} ${error.code}: the line broke`)
      await sleep(1_000)
    }
  }
  throw new Error(`the run ${run} did not end`)
}

for (let number = 1; !existsSync(process.env.CUSTOMER_STOP); number++) {
  const invoiceId = `inv-${process.env.CUSTOMER_NAME}-${number}`
  for (let left = 60; left > 0; left--) {
    try {
      const { runId } = await ask('start', { area: 'finance', workflow: 'refund', input: struct({ invoiceId, letter: `The lamp of ${invoiceId} came broken.` }), key: invoiceId })
      console.log(`taken ${invoiceId}`)
      let last
      for await (const event of events(runId)) last = event
      const { state } = await ask('wait', { area: 'finance', run: runId })
      if (state !== 'done') throw new Error(`it is ${state}`)
      // the last event has what the run brought out
      console.log(`paid ${invoiceId} ${last.event.fields.output?.structValue.fields.refundId.stringValue} ${last.type}`)
      break
    } catch (error) {
      console.log(`again ${invoiceId} ${error.code ?? error.name}: ${error.message}`.replaceAll('\n', ' '))
      await sleep(1_000)
    }
  }
  await sleep(Number(process.env.CUSTOMER_EVERY_MS))
}
runs.close()
