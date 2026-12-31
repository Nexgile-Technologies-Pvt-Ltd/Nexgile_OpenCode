/** A program talks with the help desk in the name of a person. NEXGILE_ACCESS_KEY is a token of the sign-in service for that person here. */
import { Runtime } from '@nexgile/runtime'

const desk = new Runtime().area('finance').agent('refunds').talk()
const answer = desk.stream('Is inv-1011 paid?')
for await (const piece of answer) process.stdout.write(piece)
console.log('', answer.task.state)

let said = await desk.say('Then please refund it.')
if (said.approval) {
  console.log('It asks for a yes:', said.approval.action, said.approval.amount)
  said = await said.refuse('Please send the parcel once more.')
}
console.log(said.text)
