# @nexgile/runtime

Start runs of a Nexgile Agent Runtime, wait for them and follow them, from Node 20, Bun or a page. It needs no other package.

```sh
npm install @nexgile/runtime          # or: bun add @nexgile/runtime
export NEXGILE_RUNTIME=https://agents.acme.example NEXGILE_ACCESS_KEY=nxr_…
```

<!-- in the repository -->
It is not on npm yet. Until then, take it from a checkout of this repository: `npm pack` in `sdks/clients/typescript`, and then `npm install ~/nexgile/sdks/clients/typescript/nexgile-runtime-0.0.0.tgz` in your program.
<!-- end -->

```js
import { Runtime } from '@nexgile/runtime'

const finance = new Runtime().area('finance')
const run = await finance.start('refund', LETTER, { key: 'letter-104' })
for await (const event of run.events()) console.log(event.name)
console.log((await run.result()).output)
```

[The guide](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/agents/program-libraries.md) says what the key is for, what the library does by itself when a line breaks, what can go wrong, and how to try it on your machine. The four programs of [the folder `examples`](examples) run there. [What each one needs](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/agents/program-libraries.md#try-it-on-your-machine):

```sh
node examples/refund.mjs          # a letter goes in, and what was done about it comes out
node examples/more.mjs            # what went wrong, files, all runs, a call of the Runtime
node examples/helpdesk.mjs        # a conversation in the name of a person
node examples/remember.mjs        # what a CRM knows, for the next case
```

In TypeScript, `start<{ refundId: string }>(…)` says what the run brings out, and `result().output` has that type. What the Runtime answers has its types too: `RunInfo`, `RunRow`, `Starts`, `FileInfo` and others.

## What went wrong

```js
try {
  const run = await finance.start('refund', letter, { key: letter.letterId })
  return (await run.result({ limitMs: 600_000 })).output
} catch (error) {
  if (error instanceof Refused) console.log(error.reason, error.fields)
  else if (error instanceof RunFailed) console.log(error.runId, error.state, error.code)
  else if (error instanceof TookTooLong) console.log('It goes on. Ask again later, with the same key.')
  else throw error
}
```

## Files

```js
const photo = await finance.sendFile(new Blob(['a picture of a broken chair']), 'photo.txt')
console.log(photo.id, photo.info.state)
console.log((await finance.fetchFile(photo)).length, 'bytes')
```

A file of the disk is `await openAsBlob(path)` of `node:fs`. `photo` stands in the input of a start as it is: `finance.start('claim', { photo })`.

A file that is larger than the area takes stays where it is: `await finance.linkFile('plans', 'Hall 2/measurements.csv')` hands in a link to it, when the area knows that system under the name `plans`.

## What agents remember

An administrator makes an access key of the kind **Program for the memory** for this, which can do nothing else. The same `key` of the same `source` is the same entry, however often you send it.

```js
const sent = await finance.memory.put({ owner: { customer: 'cus-1001' }, kind: 'agreement', text: '30 days to pay', key: 'crm-8817', source: 'CRM' })
console.log(sent.is)

// all that has changed since yesterday, also thousands
for (const one of await finance.memory.putAll(CRM)) console.log(one.key, one.is, one.message ?? '')

// what is remembered about a customer
for await (const entry of finance.memory.entries({ owner: { customer: 'cus-1001' } })) console.log(entry.text, 'from', entry.source)

// a correction
const found = (await finance.memory.find('how many days to pay', { owner: { customer: 'cus-1001' } })).entries[0]
await finance.memory.change(found, { text: '14 days to pay' })
```

An entry that is not kept is no error: `is` says `refused`, and `why` and `message` say the reason.

## The ends of all your runs

```js
for await (const event of finance.follow({ events: ['run.done', 'run.failed'], after: last, limitMs: 1_000 })) {
  console.log(event.runId, event.name)
  last = event.id
}
```

Without `limitMs` it goes on until the program ends. `signal` ends it from outside.

## A call of the Runtime

```js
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
```

`body` is the text or the bytes as they came, before anything reads them as JSON. `secret` can be two, while one takes the place of the other.

## Checks for a model of your own

A program with a model of its own can have each text and each call of a tool looked at, before and after, with the rules of your company. An administrator writes the policy and makes the key: [how it works](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/agents/checks-for-programs.md).

```js
const guard = new Runtime().area('finance').guard(['shop'])
const asked = await guard.prompt(
  'My name is Kim Schneider, IBAN AT61 1904 3002 3457 3201. Where is my money?',
  { talk: 'chat-7' })

if (asked.result === 'go_on' || asked.result === 'changed') {
  console.log((await guard.reply(await myModel(asked.text), { talk: 'chat-7' })).text)
} else {
  console.log(asked.says ?? asked.ask.question)
}
```

`changed` means: go on with what stands in the answer. While the Runtime is away this raises an error, so nothing goes on unchecked, unless you give `guard('shop', { whenAway })`. The whole talk with a call of a tool is `examples/guard.mjs`.

`examples/in-front-of-a-model.mjs` does all of it for a program that talks with any model of the interface of OpenAI, and that nobody wants to change.

## In a page

Never put an access key into a page: everybody who opens it can read the key. A page of the Runtime's own address needs none. There `new Runtime()` asks with the session of the person who is signed in.

Apache License 2.0.
