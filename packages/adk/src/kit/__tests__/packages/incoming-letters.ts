/** packages/agent-spec/fixtures/v1/incoming-letters in TypeScript: decides with a score, ranks a list, and lets an agent write until it is good enough. */
import { agent, agentPackage, fields, judge, list, money, optional, role, testCase, text, workflow } from '@nexgile/adk'

const writer = agent('writer', {
  title: 'Writes the answer',
  role: 'You answer the customers of a shop.',
  instructions: `Answer the letter in the language in which it is written, in at most eight sentences.
Go by the earlier answer that you get. Promise nothing that does not stand in it.
`,
  model: 'main',
  mode: 'read',
  tools: [],
  input: { letter: text({ maxLength: 20_000 }), earlier: optional(text({ maxLength: 5000 })) },
  output: { answer: text({ maxLength: 5000 }) },
  budget: { money: money('0.20', 'EUR') },
  maxModelCalls: 4,
})

const goodAnswer = judge('good-answer', {
  title: 'A good answer',
  question: 'How good is the answer to this letter?',
  scale: {
    points: [
      'It answers every question of the letter.',
      'It promises nothing that the earlier answer does not say.',
      'It speaks to the customer with respect.',
      'It is easy to read.',
      'It says what happens next.',
    ],
  },
  model: 'judge',
  of: ({ output }) => output.answer,
})

const letter = workflow('letter', {
  title: 'Answer a letter',
  timeZone: 'Europe/Berlin',
  case: { key: ({ input }) => input.number, keep: '90d' },
  triggers: [{ id: 'by-hand', kind: 'manual' }],
  input: {
    number: text({ title: 'Number of the letter', minLength: 1, maxLength: 40 }),
    letter: text({ title: 'The letter', minLength: 1, maxLength: 20_000 }),
    earlier: list(fields({ id: text({ maxLength: 40 }), text: text({ maxLength: 5000 }) }), { title: 'Earlier answers', maxItems: 100 }),
  },
  deadline: '5d',
}, (w) => {
  const about = w.classify('about', w.input.letter, {
    title: 'What is it about?',
    classes: {
      order: { title: 'Order', description: 'The customer wants to buy something.', examples: ['Please send us 200 pieces of M8x40.'] },
      question: { title: 'Question', description: 'The customer wants to know something.', examples: ['Do you deliver on Saturdays?'] },
      complaint: { title: 'Complaint', description: 'Something went wrong for the customer.', examples: ['The lamp came broken.'] },
      invoice: { title: 'Invoice', description: 'An invoice or a reminder that we should pay.' },
      other: { title: 'Something else', description: 'Everything else, such as advertising.' },
    },
    model: 'small',
    budget: { money: money('0.02', 'EUR') },
  })
  w.choose('sure', {
    title: 'Is it sure enough?',
    branches: {
      'not-sure': {
        title: 'A person says it',
        when: about.output.score.below('0.8'),
        steps: (b) => {
          const said = b.ask('who-says', {
            title: 'A person says what it is about',
            to: role('service-clerk'),
            question: `What is this letter about? The model says "${about.output.class}", but it is not sure.\n\n${w.input.letter}\n`,
            form: [{ id: 'about', label: 'What is it about?', kind: 'choice', required: true, options: [{ value: 'answer', label: 'It needs an answer' }, { value: 'none', label: 'It needs none' }] }],
            deadline: '2d',
          })
          b.choose('none', {
            title: 'Does it need an answer?',
            branches: { 'needs-none': { title: 'It needs none', when: said.output.about.is('none'), steps: (c) => c.end('no-answer', { id: 'laid-down', title: 'Laid down' }) } },
            otherwise: () => {},
          })
        },
      },
    },
    otherwise: () => {},
  })
  const best = w.rank('best', w.input.earlier, {
    title: 'The best earlier answer first',
    by: 'The earlier answer that fits best to this letter stands first. What counts is that it answers the same question.',
    max: 100,
    model: 'small',
    budget: { money: money('0.10', 'EUR') },
  })
  const answer = w.improve('write', writer, { letter: w.input.letter, earlier: best.output.best.text }, {
    title: 'Write the answer',
    score: { judges: [goodAnswer] },
    goodFrom: '4.5',
    atOnce: 2,
    max: 6,
    budget: { money: money('0.60', 'EUR') },
  })
  w.end('written', { id: 'done', title: 'Written' })
  return { about: about.output.class, answer: answer.output.best.answer, score: answer.output.score }
})

const anOrder = testCase('an-order', {
  title: 'An order is answered with the earlier answer about orders',
  workflow: letter,
  input: {
    number: 'L-1',
    letter: 'Please send us 200 pieces of the screw M8x40 by Friday. Can you do that?',
    earlier: [
      { id: 'A-1', text: 'Thank you for your order. We send screws within two working days.' },
      { id: 'A-2', text: 'We are sorry that the lamp came broken. We send you a new one.' },
    ],
  },
  expect: {
    result: 'written',
    output: [({ output }) => output.about.is('order')],
    judges: [{ judge: goodAnswer, of: ({ output }) => output.answer }],
  },
})

export default agentPackage({
  name: 'incoming-letters',
  version: '1.0.0',
  title: 'Letters that come in',
  description: 'Says what a letter is about and how sure it is, finds the best of the earlier answers, and writes an answer until it is good enough.',
  owner: role('service-lead'),
  models: {
    main: { description: 'Writes the answers.' },
    small: { description: 'Decides and ranks. A small and fast one is enough.' },
    judge: { description: 'Scores the answers. Another model than the one that writes them.' },
  },
  contents: [letter, anOrder],
})
