/** packages/agent-spec/fixtures/v1/region in TypeScript: which models may answer for an agent, and how different the answers may be. */
import { agent, agentPackage, money, role, text } from '@nexgile/adk'

export const translator = agent('translator', {
  title: 'Translates letters',
  description: 'Translates a letter into the language of the customer.',
  role: 'You translate letters.',
  instructions: 'Translate the letter into the language that is asked for. Change nothing else.\n',
  model: 'small',
  modelLabels: ['eu', 'no-training'],
  topP: '0.9',
  mode: 'read',
  tools: [],
  input: { letter: text({ maxLength: 5_000 }), language: text({ maxLength: 40 }) },
  output: { letter: text({ maxLength: 5_000 }) },
  budget: { money: money('0.05', 'EUR') },
  maxModelCalls: 2,
  timeout: '2m',
})

export const writer = agent('writer', {
  title: 'Writes letters',
  role: 'You write letters to customers of a shop in Europe.',
  instructions: 'Write a friendly letter that answers the question. Let your helper translate it.\n',
  model: 'main',
  modelLabels: ['eu'],
  temperature: '0.2',
  mode: 'read',
  tools: [],
  input: { question: text({ maxLength: 20_000 }) },
  output: { letter: text({ maxLength: 5_000 }) },
  team: { helpers: [translator] },
  budget: { money: money('0.10', 'EUR') },
  maxModelCalls: 5,
  timeout: '5m',
})

export default agentPackage({
  name: 'region',
  version: '1.0.0',
  title: 'Letters of a region',
  description: 'Two agents that say which models may answer for them, and how different the answers may be.',
  owner: role('service-lead'),
  models: { main: { description: 'Writes the letters.' }, small: { description: 'Translates them.' } },
  contents: [writer],
})
