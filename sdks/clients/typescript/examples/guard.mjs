/** A program with a model of its own asks before and after: a prompt, a tool call, the answer of the tool and the reply of the model (docs/agents/checks-for-programs.md). */
import { Runtime } from '@nexgile/runtime'

const guard = new Runtime().area('finance').guard(['shop'])
const asked = await guard.prompt(
  'My name is Kim Schneider, IBAN AT61 1904 3002 3457 3201. Where is my money?',
  { talk: 'chat-7' })
console.log(asked.result, asked.text)

const call = await guard.toolCall('pay',
  { amount: 4800, to: 'AT61 1904 3002 3457 3201' },
  { talk: 'chat-7' })
console.log(call.result, call.ask)

const found = await guard.toolAnswer('find_payment',
  { to: 'Kim Schneider', state: 'sent' },
  { talk: 'chat-7' })
console.log(found.result, found.tool)

const reply = await guard.reply(
  'Dear [person 1], your money is on its way.',
  { talk: 'chat-7' })
console.log(reply.result, reply.text)

// all of it for one question, with the model of the program in this place
const myModel = async (text) => `You wrote: ${text}`

if (asked.result === 'go_on' || asked.result === 'changed') {
  console.log((await guard.reply(await myModel(asked.text), { talk: 'chat-7' })).text)
} else {
  console.log(asked.says ?? asked.ask.question)
}
