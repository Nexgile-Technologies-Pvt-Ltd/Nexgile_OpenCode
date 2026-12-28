/** Simulated users (docs/agents/simulated-users.md) and tests of a talk: what would end every conversation before its first answer. */
import { filePath, type PackageTest, type ProblemPath, type Wish } from '../schema/index.ts'
import { type Add, HERE, listed } from './finding.ts'
import type { Known } from './known.ts'

export function checkWishes(known: Known, add: Add): void {
  for (const wish of Object.values(known.pkg.wishes)) {
    if ('agent' in wish.with) checkTalk(known, filePath('wishes', wish.id), ['with', 'agent'], wish.with.agent, 'The wish', add)
    else checkLetter(known, wish, wish.with, add)
  }
  for (const test of Object.values(known.pkg.tests)) if (test.talk && test.agent !== undefined) checkTalk(known, filePath('tests', test.id), ['agent'], test.agent, 'The test', add)
}

function checkTalk(known: Known, file: string, path: ProblemPath, id: string, whose: 'The wish' | 'The test', add: Add): void {
  const agent = known.agent(id)
  if (!agent || agent.chat) return
  const others = Object.values(known.pkg.agents).filter(({ chat }) => chat).map(({ id }) => id)
  add({
    code: 'CANNOT_TALK', file, path,
    message: `${whose} is about a conversation with the agent "${id}", and nobody can talk with it: it has no "chat".${others.length > 0 ? ` People can talk with ${listed(others, 5)}.` : ''}`,
    fix: `Add "chat" to ${filePath('agents', id)}, or name ${others.length > 0 ? 'one of the others' : 'a workflow'} ${HERE}.`,
  })
}

function checkLetter(known: Known, { id, input = {} }: Wish, { workflow: name, letter }: Extract<Wish['with'], { workflow: string }>, add: Add): void {
  const workflow = known.workflow(name)
  if (!workflow) return
  const file = filePath('wishes', id)
  const { properties, required = [] } = workflow.input
  const field = Object.hasOwn(properties, letter) ? properties[letter]! : null
  if (field?.type !== 'string') {
    const texts = Object.entries(properties).flatMap(([name, { type }]) => (type === 'string' ? [name] : []))
    add({
      code: 'WISH_WITHOUT_LETTER', file, path: ['with', 'letter'],
      message: `The person writes the field "${letter}", and ${field ? 'it is no text' : `the input of the workflow "${name}" has no such field`}.${texts.length > 0 ? ` These are texts: ${listed(texts, 5)}.` : ''}`,
      fix: `Write the name of a text of the input ${HERE}.`,
    })
  }
  const missing = required.filter((field) => field !== letter && !Object.hasOwn(input, field))
  if (missing.length > 0) {
    add({
      code: 'WISH_WITHOUT_INPUT', file, path: ['input'],
      message: `The workflow "${name}" does not begin without ${listed(missing.map((one) => `"${one}"`), 5)}, and the wish does not give ${missing.length === 1 ? 'it' : 'them'}.`,
      fix: `Write ${missing.length === 1 ? 'it' : 'them'} into "input" ${HERE}.`,
    })
  }
}
