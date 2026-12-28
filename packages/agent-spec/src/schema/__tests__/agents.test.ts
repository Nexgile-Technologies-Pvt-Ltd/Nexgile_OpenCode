import { describe, expect, test } from 'bun:test'
import { AgentSchema, PACKAGE_LIMITS as L, toolOf } from '../index.ts'
import { largestAgent, long, smallestAgent } from './examples.ts'
import { onlyProblem, places, valid, without } from './helpers.ts'

const agent = (change: Record<string, unknown>) => ({ ...smallestAgent, ...change })

describe('an agent', () => {
  test('the smallest and the largest are valid', () => {
    valid(AgentSchema, smallestAgent)
    valid(AgentSchema, largestAgent)
  })

  test('one over each maximum is not', () => {
    const list = (count: number, word: string) => Array.from({ length: count }, (_, index) => `${word}${index}`)
    const over: [string, unknown, string][] = [
      ['id', long(L.id + 1, 'a'), 'id wrong_value'],
      ['title', long(L.title + 1), 'title wrong_value'],
      ['description', long(L.description + 1), 'description wrong_value'],
      ['role', long(L.role + 1), 'role wrong_value'],
      ['instructions', long(L.instructions + 1), 'instructions wrong_value'],
      ['tools', list(L.tools + 1, 'read:r-'), 'tools too_large'],
      ['knows', list(L.tools + 1, 'rule:r-'), 'knows too_large'],
      ['skills', list(L.skills + 1, 's-'), 'skills too_large'],
      ['input', { type: 'object', properties: Object.fromEntries(list(L.fields + 1, 'f').map((name) => [name, { type: 'string' }])) }, 'input.properties wrong_value'],
      ['output', { type: 'object', properties: { a: { type: 'string', enum: list(L.choices + 1, 'c') } } }, 'output.properties.a.enum too_large'],
      ['max_model_calls', L.modelCalls + 1, 'max_model_calls too_large'],
      ['max_model_calls', 0, 'max_model_calls wrong_value'],
      ['max_answer_tokens', L.answerTokens + 1, 'max_answer_tokens too_large'],
      ['max_tool_calls', L.toolCalls + 1, 'max_tool_calls too_large'],
      ['timeout', `${L.days + 1}d`, 'timeout wrong_value'],
      ['budget', { money: { amount: '1.00', currency: 'EUR' }, tokens: L.tokens + 1 }, 'budget.tokens too_large'],
      ['budget', { money: { amount: `1${long(18, '0')}`, currency: 'EUR' } }, 'budget.money.amount wrong_value'],
    ]
    for (const [field, value, place] of over) expect(places(AgentSchema, { ...largestAgent, [field]: value })).toEqual([place])
  })

  test('how different the answers may be is a number in quotes, and labels are names that stand there once', () => {
    for (const temperature of ['0', '0.0', '0.25', '1', '1.99', '2', '2.0', '2.00']) valid(AgentSchema, agent({ temperature }))
    for (const top_p of ['0', '0.05', '0.9', '1', '1.0', '1.00']) valid(AgentSchema, agent({ top_p }))
    valid(AgentSchema, agent({ model_labels: Array.from({ length: L.modelLabels }, (_, index) => `label-${index}`) }))
    expect(onlyProblem(AgentSchema, agent({ temperature: 0.2 }), 'temperature')).toBe('Here stands the number 0.2, but it has to be a text. Put it in quotes: "0.2".')
    const range = 'with at most two digits after the point'
    for (const wrong of ['2.01', '3', '-0.1', '0.123', '.5', '1.', '1e0', '0,5', '', ' 1', 'hot', '00.1']) expect(onlyProblem(AgentSchema, agent({ temperature: wrong }), 'temperature')).toBe(`Write a number from 0 to 2 in quotes, ${range}: "0.2".`)
    for (const wrong of ['1.01', '2', '-0', '0.999']) expect(onlyProblem(AgentSchema, agent({ top_p: wrong }), 'top_p')).toBe(`Write a number from 0 to 1 in quotes, ${range}: "0.9".`)
    const labels: [unknown, string][] = [
      [[], 'model_labels wrong_value'],
      ['eu', 'model_labels wrong_type'],
      [['EU'], 'model_labels[0] wrong_value'],
      [['eu', 'eu'], 'model_labels[1] wrong_value'],
      [Array.from({ length: L.modelLabels + 1 }, (_, index) => `label-${index}`), 'model_labels too_large'],
    ]
    for (const [value, place] of labels) expect(places(AgentSchema, agent({ model_labels: value }))).toEqual([place])
    // which models step in is for the area to say
    expect(places(AgentSchema, agent({ next: ['another'] }))).toEqual(['next unknown_field'])
  })

  test('a sign of life is one short question and nothing else', () => {
    valid(AgentSchema, agent({ sign_of_life: { question: 'Which refunds do you take care of?' } }))
    expect(onlyProblem(AgentSchema, agent({ sign_of_life: {} }), 'sign_of_life.question')).toStartWith('The field "question" is missing.')
    const wrong: [unknown, string][] = [
      ['Which refunds?', 'sign_of_life wrong_type'],
      [{ question: '' }, 'sign_of_life.question wrong_value'],
      [{ question: '?'.repeat(L.signOfLife + 1) }, 'sign_of_life.question wrong_value'],
      [{ question: 5 }, 'sign_of_life.question wrong_type'],
      [{ question: 'Which refunds?', every: '1h' }, 'sign_of_life.every unknown_field'],
    ]
    for (const [value, place] of wrong) expect(places(AgentSchema, agent({ sign_of_life: value }))).toEqual([place])
  })

  test('people talk with it: who, how long and for how much is always said', () => {
    const chat = { open_to: ['role:employee'], time_zone: 'Europe/Berlin', keep: '30d', max_turns: 50, budget: { money: { amount: '1.00', currency: 'EUR' } } }
    valid(AgentSchema, agent({ chat }))
    for (const field of Object.keys(chat) as (keyof typeof chat)[]) expect(onlyProblem(AgentSchema, agent({ chat: without(chat, field) }), `chat.${field}`)).toStartWith(`The field "${field}" is missing.`)
    const wrong: [string, unknown, string][] = [
      ['open_to', [], 'chat.open_to wrong_value'],
      ['open_to', ['employee'], 'chat.open_to[0] wrong_value'],
      ['open_to', ['role:employee', 'role:employee'], 'chat.open_to[1] wrong_value'],
      ['open_to', Array.from({ length: L.openTo + 1 }, (_, index) => `role:r-${index}`), 'chat.open_to too_large'],
      ['time_zone', 'Europe/Bonn', 'chat.time_zone wrong_value'],
      ['keep', `${L.days + 1}d`, 'chat.keep wrong_value'],
      ['keep', 'forever', 'chat.keep wrong_value'],
      ['max_turns', 0, 'chat.max_turns wrong_value'],
      ['max_turns', 1.5, 'chat.max_turns wrong_type'],
      ['max_turns', L.chatTurns + 1, 'chat.max_turns too_large'],
      ['budget', { money: { amount: '0', currency: 'EUR' } }, 'chat.budget.money.amount wrong_value'],
    ]
    for (const [field, value, place] of wrong) expect(places(AgentSchema, agent({ chat: { ...chat, [field]: value } }))).toEqual([place])
    for (const history of [{}, { last: 1 }, { last: L.chatHistory, older: 'summary', model: 'small' }, { older: 'left_out' }]) valid(AgentSchema, agent({ chat: { ...chat, history } }))
    for (const [history, place] of [
      [{ last: 0 }, 'chat.history.last wrong_value'], [{ last: 2.5 }, 'chat.history.last wrong_type'], [{ last: L.chatHistory + 1 }, 'chat.history.last too_large'],
      [{ older: 'forget' }, 'chat.history.older wrong_value'], [{ model: 'Small One' }, 'chat.history.model wrong_value'], [{ first: 1 }, 'chat.history.first unknown_field'],
    ] as const) expect(places(AgentSchema, agent({ chat: { ...chat, history } }))).toEqual([place])
    for (const examples of [['Where is my laptop?'], ['Größe?', 'مرحبا', '1 < 2 & <b>3</b>']]) valid(AgentSchema, agent({ chat: { ...chat, examples } }))
    for (const [examples, place] of [
      [[], 'chat.examples wrong_value'], [['a', 'b', 'c', 'd'], 'chat.examples too_large'], [['a', 'a'], 'chat.examples[1] wrong_value'], [['x'.repeat(L.chatExample + 1)], 'chat.examples[0] wrong_value'], [['Two\nlines'], 'chat.examples[0] wrong_value'],
      [[' '], 'chat.examples[0] wrong_value'], [[5], 'chat.examples[0] wrong_type'], [5, 'chat.examples wrong_type'],
    ] as const) expect(places(AgentSchema, agent({ chat: { ...chat, examples } }))).toEqual([place])
  })

  test('every field that is required says so', () => {
    for (const field of Object.keys(smallestAgent) as (keyof typeof smallestAgent)[]) {
      expect(onlyProblem(AgentSchema, without(smallestAgent, field), field)).toStartWith(`The field "${field}" is missing.`)
    }
  })

  test('each tool is named one by one', () => {
    expect(onlyProblem(AgentSchema, agent({ tools: ['read:*'] }), 'tools[0]')).toContain('Name each one by itself')
    expect(onlyProblem(AgentSchema, agent({ tools: ['get-invoice'] }), 'tools[0]')).toContain('"read:get-invoice"')
    expect(onlyProblem(AgentSchema, agent({ tools: ['shell:bash'] }), 'tools[0]')).toContain('"action:" and an id')
    expect(onlyProblem(AgentSchema, agent({ tools: ['read:a', 'read:b', 'read:a'] }), 'tools[2]')).toContain('twice')
    expect(onlyProblem(AgentSchema, agent({ tools: ['read:GetInvoice'] }), 'tools[0]')).toContain('"get-invoice"')
    expect(toolOf('action:book-refund')).toEqual({ kind: 'action', id: 'book-refund' })
  })

  test('a reading agent with a writing tool is a finding of the whole check, not of the shape', () => {
    valid(AgentSchema, agent({ mode: 'read', tools: ['action:book-refund'] }))
  })

  test('an unknown field is named, with the one that was meant', () => {
    expect(onlyProblem(AgentSchema, agent({ max_modelcalls: 3 }), 'max_modelcalls')).toContain('Did you mean "max_model_calls"?')
    expect(onlyProblem(AgentSchema, agent({ temprature: 3 }), 'temprature')).toContain('Did you mean "temperature"?')
    expect(onlyProblem(AgentSchema, agent({ creativity: 3 }), 'creativity')).toContain('Possible here: id, title')
    expect(places(AgentSchema, agent({ foo: 1, bar: 2 }))).toEqual(['foo unknown_field', 'bar unknown_field'])
    expect(onlyProblem(AgentSchema, agent({ budget: { ...smallestAgent.budget, usd: 1 } }), 'budget.usd')).toContain('"usd"')
  })

  test('a budget as a number, without a currency, or of nothing', () => {
    const budget = (money: unknown) => agent({ budget: { money } })
    expect(onlyProblem(AgentSchema, budget({ amount: 0.1, currency: 'USD' }), 'budget.money.amount')).toContain('Write "0.10"')
    expect(places(AgentSchema, budget({ amount: '0.10' }))).toEqual(['budget.money.currency missing'])
    expect(onlyProblem(AgentSchema, budget({ amount: '0.10', currency: 'usd' }), 'budget.money.currency')).toContain('capital letters')
    expect(places(AgentSchema, budget({ amount: '0', currency: 'USD' }))).toEqual(['budget.money.amount wrong_value'])
  })
})
