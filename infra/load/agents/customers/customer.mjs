/** A program of a customer that asks for refunds all day, with the library of npm. What it prints is the same in every language (../customers.ts). */
import { existsSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { Runtime } from '@nexgile/runtime'

const finance = new Runtime().area('finance')
for (let number = 1; !existsSync(process.env.CUSTOMER_STOP); number++) {
  const invoiceId = `inv-${process.env.CUSTOMER_NAME}-${number}`
  for (let left = 60; left > 0; left--) {
    try {
      const run = await finance.start('refund', { invoiceId, letter: `The lamp of ${invoiceId} came broken.` }, { key: invoiceId })
      console.log(`taken ${invoiceId}`)
      const names = []
      for await (const event of run.events()) names.push(event.name)
      const { output } = await run.result()
      console.log(`paid ${invoiceId} ${output.refundId} ${names.at(-1)}`)
      break
    } catch (error) {
      console.log(`again ${invoiceId} ${error.name}: ${error.message}`.replaceAll('\n', ' '))
      await sleep(1_000)
    }
  }
  await sleep(Number(process.env.CUSTOMER_EVERY_MS))
}
