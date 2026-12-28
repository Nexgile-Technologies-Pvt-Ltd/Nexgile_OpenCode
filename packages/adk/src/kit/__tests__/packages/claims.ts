/** packages/agent-spec/fixtures/v1/claims in TypeScript: an agent with two skills, one of which is a folder with a table, a program and a picture. */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agent, agentPackage, date, role, skill, testCase, text, workflow } from '@nexgile/adk'
import { skillFolder } from '@nexgile/adk/folders'

const FOLDER = resolve(import.meta.dir, '../../../../../agent-spec/fixtures/v1/claims/skills/claim-letters')
export const claimLetters = skillFolder(FOLDER)

const houseStyle = skill('house-style', {
  description: 'How we write dates, amounts and names in every letter.',
  body: 'Write a day as 18 January 2027 and an amount as 1,200.00 euros. Use the name of the customer once, at the beginning.\n',
})

const claimWriter = agent('claim-writer', {
  title: 'Claim writer',
  description: 'Writes the answer to a claim, and says until when it has to be sent.',
  role: 'You write letters for the service team of a company that sells pumps.',
  instructions: `Write the answer to the claim below. How such a letter is written stands in the skill "claim-letters", and the day until
which it has to be sent comes from its program. Read both before you write.
`,
  model: 'main',
  mode: 'read',
  tools: [],
  skills: [claimLetters, houseStyle],
  input: { received: 'date', claim: text({ maxLength: 4000 }) },
  output: { letter: text({ maxLength: 4000 }), answer_by: 'date' },
  budget: { money: { amount: '0.20', currency: 'EUR' } },
  maxModelCalls: 8,
})

const claim = workflow('claim', {
  title: 'Answer a claim',
  description: 'One letter for one claim. A person sends it.',
  timeZone: 'Europe/Berlin',
  case: { key: ({ input }) => input.number, keep: '90d' },
  triggers: [{ id: 'by-hand', kind: 'manual' }],
  input: { number: text({ minLength: 1, maxLength: 40, title: 'Number of the claim' }), received: date({ title: 'Day on which it came' }), claim: text({ maxLength: 4000, title: 'What the customer wrote' }) },
  deadline: '1d',
}, (w) => {
  const write = w.agent('write', claimWriter, { received: w.input.received, claim: w.input.claim }, { title: 'Write the letter' })
  w.end('written', { title: 'The letter is there', message: `Send it until ${write.output.answer_by}.` })
  return { answer_by: write.output.answer_by }
})

export default agentPackage({
  name: 'claims',
  version: '1.0.0',
  title: 'Answers to claims',
  description: 'Writes the answer to a customer who got damaged goods, as the handbook of the service team says.',
  owner: role('service-lead'),
  models: { main: {} },
  contents: [claim, testCase('damaged-pump', {
    title: 'The answer to a damaged pump comes within fourteen days',
    workflow: claim,
    input: { number: 'C-1007', received: '2027-01-04', claim: 'The housing of the pump was cracked when we opened the box.' },
    expect: { result: 'written', output: ['${output.answer_by} == 2027-01-18'] },
  })],
})

/** The files of the skill as somebody writes them in code. */
export const inCode = (): Record<string, string | Uint8Array> => ({
  'references/tone.md': readFileSync(join(FOLDER, 'references/tone.md'), 'utf8'),
  'references/answers.csv': readFileSync(join(FOLDER, 'references/answers.csv'), 'utf8'),
  'scripts/answer_by.py': readFileSync(join(FOLDER, 'scripts/answer_by.py'), 'utf8'),
  'assets/paper.png': readFileSync(join(FOLDER, 'assets/paper.png')),
})
