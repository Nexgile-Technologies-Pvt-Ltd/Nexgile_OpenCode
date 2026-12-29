/** What a program needs besides the first six lines: a no of the Runtime, files, the ends of all its runs, and a call of the Runtime. */
import { checkWebhook, Refused, RunFailed, Runtime, TookTooLong, WrongSignature } from '@nexgile/runtime'

const finance = new Runtime().area('finance')

// what went wrong
async function refund(letter) {
  try {
    const run = await finance.start('refund', letter, { key: letter.letterId })
    return (await run.result({ limitMs: 600_000 })).output
  } catch (error) {
    if (error instanceof Refused) console.log(error.reason, error.fields)
    else if (error instanceof RunFailed) console.log(error.runId, error.state, error.code)
    else if (error instanceof TookTooLong) console.log('It goes on. Ask again later, with the same key.')
    else throw error
  }
}
console.log(await refund({ letterId: 'letter-105' }))

// a file
const photo = await finance.sendFile(new Blob(['a picture of a broken chair']), 'photo.txt')
console.log(photo.id, photo.info.state)
console.log((await finance.fetchFile(photo)).length, 'bytes')

// the ends of all runs that this key has started. A real program has no limit here, and keeps the last id
let last
try {
  for await (const event of finance.follow({ events: ['run.done', 'run.failed'], after: last, limitMs: 1_000 })) {
    console.log(event.runId, event.name)
    last = event.id
  }
} catch (error) {
  if (!(error instanceof TookTooLong)) throw error
  console.log('Nothing more for a second')
}

// a call of the Runtime, in the web server of your choice
async function onCall(body, headers, secret) {
  try {
    const said = await checkWebhook(body, headers, secret)
    console.log(said.type, said.data.run)
    return 204
  } catch (error) {
    if (error instanceof WrongSignature) return 401
    throw error
  }
}
const headers = { 'webhook-id': 'call_1', 'webhook-timestamp': String(Math.floor(Date.now() / 1000)), 'webhook-signature': 'v1,bm90IG91cnM=' }
console.log(await onCall('{"type":"run.done"}', headers, 'made up for this example alone'))
