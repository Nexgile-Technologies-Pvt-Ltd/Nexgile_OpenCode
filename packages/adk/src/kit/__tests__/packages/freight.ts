/** packages/agent-spec/fixtures/v1/freight in TypeScript: a system that speaks SOAP, answers in XML, and gives tables and notes as texts. */
import { action, agentPackage, date, decimal, integer, list, object, optional, policy, read, role, testCase, text, workflow } from '@nexgile/adk'

const LEAD = role('dispatch-lead')
const LIVE = { connection: 'yard', state: 'approved', owner: LEAD, valid: { from: '2026-01-01', until: null } } as const
const from = (ref: string) => ({ ...LIVE, source: { kind: 'service', ref } }) as const
const { connection: _, ...OWNED } = LIVE

const NUMBER = text({ minLength: 1, maxLength: 40 })
const DELIVERY_NUMBER = text({ title: 'Number of the delivery', minLength: 1, maxLength: 40 })
const FREIGHT = 'xmlns:f="http://freight.example/2009"'

const delivery = object('delivery', {
  title: 'Delivery',
  description: 'What one lorry brings to one address.',
  key: ['number'],
  fields: { number: text({ title: 'Number of the delivery' }), day: date(), state: 'text', note: 'text' },
  ...OWNED,
  source: { kind: 'service', ref: 'delivery-service.wsdl' },
})

const getDelivery = read('delivery', {
  title: 'Read a delivery',
  object: delivery,
  call: ({ input, output }) => ({
    method: 'POST',
    path: '/services/delivery',
    soap: {
      version: '1.1',
      action: 'http://freight.example/GetDelivery',
      body: `<f:GetDelivery ${FREIGHT}>\n  <f:Number>${input.number}</f:Number>\n</f:GetDelivery>\n`,
    },
    isError: output.State.is('UNKNOWN'),
  }),
  input: { number: NUMBER },
  output: {
    Number: 'text',
    Day: date(),
    State: 'text',
    Weight: optional({ _unit: optional('text'), _text: decimal() }),
    Item: list({ Article: 'text', Pieces: 'integer' }),
  },
  ...from('delivery-service.wsdl'),
})
const pricesOfDay = read('prices-of-day', {
  title: 'Read what a day costs',
  call: ({ input }) => ({
    method: 'GET',
    path: '/export/prices.csv',
    query: { day: input.day },
    answer: { kind: 'csv', separator: ';', columns: { day: 'Liefertag', price: 'Preis (EUR)', room: 'Freie Plätze' }, decimalSign: ',', limit: 50 },
  }),
  input: { day: date() },
  output: list({ day: date(), price: decimal({ currency: 'EUR' }), room: 'integer' }, { maxItems: 50 }),
  ...from('prices.csv'),
})
const stopsOfDay = read('stops-of-day', {
  title: 'Read the stops of a day',
  call: ({ input }) => ({
    method: 'POST',
    path: '/export/stops',
    xml: `<Stops><Day>${input.day}</Day></Stops>\n`,
    answer: { kind: 'csv', separator: 'tab', columns: ['number', 'town', 'pieces'], limit: 200 },
  }),
  input: { day: date() },
  output: list({ number: 'text', town: 'text', pieces: optional(integer()) }, { maxItems: 200 }),
  ...from('stops.txt'),
})
const noteOfDriver = read('note-of-driver', {
  title: 'Read what the driver has written',
  call: { method: 'GET', path: '/notes/{number}.txt', answer: { kind: 'text', limit: 4000 } },
  input: { number: NUMBER },
  output: text({ maxLength: 4000 }),
  ...from('notes'),
})
const note = read('note', {
  title: 'Read the note of the customer',
  object: delivery,
  call: { method: 'GET', path: '/deliveries/{number}', answer: { kind: 'xml', namespaces: { customer: 'http://freight.example/customers' } } },
  input: { number: NUMBER },
  output: { Id: 'text', customer_Id: optional('text'), Note: optional('text') },
  ...from('deliveries.xsd'),
})

const PLANNED = {
  object: delivery,
  keySentAs: { field: 'MessageID' },
  limit: { countOf: 'actions', max: 40, per: 'day', for: 'area' },
  ...from('planning-service.wsdl'),
} as const
const MESSAGE_ID = '<a:MessageID xmlns:a="http://www.w3.org/2005/08/addressing"/>\n'

const cancelMove = action('cancel-move', {
  ...PLANNED,
  title: 'Put a delivery back on its old day',
  call: ({ input }) => ({
    method: 'POST',
    path: '/services/planning',
    soap: { version: '1.2', action: 'http://freight.example/CancelMove', header: MESSAGE_ID, body: `<f:CancelMove ${FREIGHT}>\n  <f:Number>${input.number}</f:Number>\n</f:CancelMove>\n` },
  }),
  input: { number: DELIVERY_NUMBER },
  effect: 'final',
  undo: null,
  key: ({ run, input }) => [run.caseId, input.number],
  check: { read: getDelivery, with: ({ input }) => ({ number: input.number }), expect: ({ output }) => output.State.is('planned') },
  approval: { when: 'never', reason: 'It only takes back what this package has done.' },
})
const moveDelivery = action('move-delivery', {
  ...PLANNED,
  title: 'Move a delivery to another day',
  call: ({ input }) => ({
    method: 'POST',
    path: '/services/planning',
    soap: {
      version: '1.2',
      action: 'http://freight.example/MoveDelivery',
      header: MESSAGE_ID,
      body: `<f:MoveDelivery ${FREIGHT}>\n  <f:Number>${input.number}</f:Number>\n  <f:Day>${input.day}</f:Day>\n</f:MoveDelivery>\n`,
    },
  }),
  input: { number: DELIVERY_NUMBER, day: date({ title: 'New day' }) },
  output: { Day: date() },
  effect: 'reversible',
  undo: cancelMove,
  key: ({ run, input }) => [run.caseId, input.number, input.day],
  check: { read: getDelivery, with: ({ input }) => ({ number: input.number }), expect: ({ input, output }) => output.Day.is(input.day) },
  approval: { when: 'never', reason: 'The day has room, and the customer has asked for it.' },
})
const writeNote = action('write-note', {
  title: 'Write a note for the driver',
  object: delivery,
  call: ({ input }) => ({
    method: 'PUT',
    path: '/deliveries/{number}/note',
    headers: { 'Content-Type': 'text/xml; charset=utf-8' },
    xml: `<Note language="${input.language}">\n  <Text>${input.text}</Text>\n  <!-- without a phone number, this element is not sent -->\n  <Phone>${input.phone}</Phone>\n</Note>\n`,
    answer: { kind: 'json' },
  }),
  input: { number: NUMBER, text: text({ title: 'Note', maxLength: 500 }), phone: optional(text({ maxLength: 40 })), language: optional(text({ maxLength: 5 })) },
  effect: 'final',
  undo: null,
  key: ({ run, input }) => [run.caseId, input.number],
  keySentAs: { header: 'Idempotency-Key' },
  check: { read: note, with: ({ input }) => ({ number: input.number }), expect: ({ input, output }) => output.Note.isMissing().not().and(output.Note.is(input.text)) },
  limit: { countOf: 'actions', max: 200, per: 'day', for: 'area' },
  approval: { when: 'never', reason: 'The customer has written it, and only the driver reads it.' },
  ...from('deliveries.xsd'),
})

const moving = workflow(
  'move-delivery',
  {
    title: 'Move a delivery to another day',
    timeZone: 'Europe/Berlin',
    case: { key: ({ input }) => input.number, keep: '30d' },
    triggers: [{ id: 'by-hand', kind: 'manual' }],
    input: { number: DELIVERY_NUMBER, day: date({ title: 'New day' }), note: optional(text({ title: 'For the driver', maxLength: 500 })) },
    deadline: '1d',
  },
  (w) => {
    const { number, day, note } = w.input
    const look = w.read('look', getDelivery, { number }, { title: 'Read the delivery' })
    const prices = w.read('prices', pricesOfDay, { day }, { title: 'Read what the day costs' })
    const stops = w.read('stops', stopsOfDay, { day }, { title: 'Read the stops of the day' })
    w.choose('is-possible', {
      title: 'Has the day room?',
      branches: {
        room: {
          title: 'There is room',
          when: look.output.State.is('planned').and(prices.output.length().above(0)).and(stops.output.length().below(40)),
          steps: (b) => {
            b.action('move', moveDelivery, { number, day }, { title: 'Move it', onFailure: 'stop' })
            // the program has changed the delivery itself, so what comes next is decided with what stands there now
            const again = b.read('again', getDelivery, { number }, { title: 'Read the delivery again' })
            b.action('tell', writeNote, { number, text: note, language: 'en' }, { title: 'Tell the driver', when: note.isMissing().not().and(again.output.State.is('planned')), onFailure: 'stop' })
            b.end('moved', { title: 'Moved', message: `Delivery ${number} comes on ${day}.` })
          },
        },
      },
      otherwise: (b) => {
        const remark = b.read('remark', noteOfDriver, { number }, { title: 'Read what the driver has written' })
        b.end('not-possible', { id: 'full', title: 'Not possible', message: `This day has no room. The driver writes: ${remark.output}` })
      },
    })
  },
)

const move = policy(
  'move',
  ['delivery', 'prices-of-day', 'stops-of-day', 'note-of-driver', 'move-delivery', 'write-note', 'cancel-move']
    .map((id) => `permit (principal == Workflow::"move-delivery", action == Action::"${id}", resource);\n`)
    .join('\n'),
)
const anotherDay = testCase('another-day', {
  title: 'A day with room gets the delivery',
  workflow: moving,
  input: { number: 'D-4711', day: '2027-03-05', note: 'The gate is behind the house.' },
  expect: { result: 'moved', actions: [{ action: moveDelivery, times: 1, with: { number: 'D-4711' } }, { action: writeNote, times: 1 }] },
})

export default agentPackage({
  name: 'freight',
  version: '1.0.0',
  title: 'Move a delivery to another day',
  description: 'A customer asks for another day. The delivery is moved when the day has room, and the driver reads the note of the customer.',
  owner: LEAD,
  connections: { yard: { kind: 'http', title: 'The system of the freight company', access: 'itself' } },
  contents: [moving, move, anotherDay],
})
