import { describe, expect, test } from 'bun:test'
import { bytesOfDraft, unreadableBecause } from '../../files/index.ts'
import { filePath, walkSteps, type Json, type Workflow } from '../../schema/index.ts'
import { ourDuration } from '../draft.ts'
import { readBpmn, type BpmnFlow, type BpmnRead } from '../index.ts'

const SPACE = 'http://www.omg.org/spec/BPMN/20100524/MODEL'
/** Lines as `a > b`, with a name and a condition: `a > b : yes : amount > 5`. Each has the id `a-b`. */
const lines = (text: string): string =>
  text.trim().split(/\s*[\n;]\s*/).map((line) => {
    const [way = '', name = '', when = ''] = line.split(' : ')
    const [from, to] = way.split(' > ')
    return `<sequenceFlow id="${from}-${to}" sourceRef="${from}" targetRef="${to}" name="${name}">${when && `<conditionExpression>${when}</conditionExpression>`}</sequenceFlow>`
  }).join('')
const process = (inner: string, name = 'Refund') => `<definitions xmlns="${SPACE}"><message id="m" name="Goods arrived"/><process id="p" name="${name}">${inner}</process></definitions>`
const node = (type: string, id: string, name = id, inner = '', more = '') => `<${type} id="${id}" name="${name}" ${more}>${inner}</${type}>`
const all = (type: string, ...ids: string[]) => ids.map((id) => node(type, id)).join('')

function flowOf(read: BpmnRead): BpmnFlow {
  if (!read.ok || read.flows.length !== 1) throw new Error(JSON.stringify(read))
  return read.flows[0]!
}
const drawn = (inner: string) => flowOf(readBpmn(process(inner)))

/** The steps as words: `choose how (yes: a b; else: c)`. */
function shape(steps: Json): string {
  return (steps as Array<Record<string, Json>>).map((step) => {
    const inside = [
      ...((step.branches as Array<Record<string, Json>> | undefined) ?? []).map((branch) => `${branch.id as string}: ${shape(branch.steps!)}`),
      ...(step.otherwise ? [`else: ${shape((step.otherwise as Record<string, Json>).steps!)}`] : []),
      ...(step.steps ? [shape(step.steps)] : []),
    ].join('; ')
    const failure = step.on_failure as string | { steps: Json; then: string } | undefined
    const failing = failure === undefined ? '' : typeof failure === 'string' ? ` !${failure}` : ` !(${shape(failure.steps)} then ${failure.then})`
    return `${step.kind as string} ${step.id as string}${inside === '' ? '' : ` (${inside})`}${failing}`
  }).join(', ')
}
const shapeOf = (flow: BpmnFlow) => shape(flow.value.steps!)

describe('the order of the work', () => {
  test('one after the other, with who does it and what it is called', () => {
    const flow = drawn(`
      <documentation>How we give money back.</documentation>
      <laneSet><lane name="Service desk"><flowNodeRef>read</flowNodeRef><childLaneSet><lane name="Night shift"><flowNodeRef>approve</flowNodeRef></lane></childLaneSet></lane></laneSet>
      ${node('startEvent', 's', 'A letter comes in')}${node('userTask', 'read', 'Read the letter', '<documentation>Find the invoice.</documentation>')}${node('manualTask', 'approve', 'Approve')}
      ${node('serviceTask', 'book', 'Book it')}${node('businessRuleTask', 'limit', 'Look up the limit')}${node('sendTask', 'send', 'Send the letter')}${node('endEvent', 'e', 'Sent')}
      ${lines('s > read; read > approve; approve > book; book > limit; limit > send; send > e')}`)
    expect(flow).toMatchObject({ id: 'refund', title: 'Refund', steps: 6, notes: [] })
    expect(flow.value).toMatchObject({
      title: 'Refund', description: 'How we give money back.', triggers: [{ id: 'a-letter-comes-in', title: 'A letter comes in', kind: 'manual' }],
      steps: [
        { id: 'read-the-letter', title: 'Read the letter', description: 'Find the invoice.', kind: 'ask', to: 'role:service-desk' }, { id: 'approve', kind: 'ask', to: 'role:night-shift' }, { id: 'book-it', kind: 'action' },
        { id: 'look-up-the-limit', kind: 'rule' }, { id: 'send-the-letter', kind: 'action' }, { id: 'sent', kind: 'end', result: 'sent' },
      ],
    })
  })

  test('a gateway that decides: branches up to where they meet, the usual one as "otherwise", and each condition as a note', () => {
    const flow = drawn(`${all('userTask', 'a', 'b', 'c', 'd')}${node('exclusiveGateway', 'g', 'How much?', '', 'default="g-c"')}${node('exclusiveGateway', 'j', '')}${lines('a > g; g > b : over 500 : amount > 500; g > c : small; b > j; c > j; j > d')}`)
    expect(shapeOf(flow)).toBe('ask a, choose how-much (over-500: ask b; else: ask c), ask d')
    expect(flow.notes).toEqual([{ step: 'how-much', about: 'when', branch: 'over 500', text: 'amount > 500' }])
  })

  test('a way that ends does not keep the others from meeting', () => {
    const flow = drawn(`${all('userTask', 'a', 'b', 'c')}${node('exclusiveGateway', 'g', '')}${node('endEvent', 'no', 'Refused')}${node('endEvent', 'e', 'Done')}${lines('g > a : one; g > b : two; g > no : too old; a > c; b > c; c > e')}`)
    expect(shapeOf(flow)).toBe('choose choose (one: ask a; two: ask b; too-old: end refused), ask c, end done')
  })

  test('side by side, and several of many', () => {
    const beside = `${all('userTask', 'a', 'b', 'c')}${node('endEvent', 'e1', '')}${node('endEvent', 'e2', '')}`
    expect(shapeOf(drawn(`${beside}${node('parallelGateway', 'g', '')}${node('parallelGateway', 'j', '')}${lines('g > a; g > b; a > j; b > j; j > c')}`))).toBe('parallel parallel (a: ask a; b: ask b), ask c')
    // Without a gateway BPMN goes both ways. The end of one way is not the end of the other
    expect(shapeOf(drawn(`${beside}${lines('c > a; c > b; a > e1; b > e2')}`))).toBe('ask c, parallel parallel (a: ask a; b: ask b)')
    const some = drawn(`${beside}${node('inclusiveGateway', 'g', 'Which ones?')}${node('inclusiveGateway', 'j', '')}${lines('g > a : letter : hasLetter; g > b : call; a > j; b > j; j > c')}`)
    expect(shapeOf(some)).toBe('parallel which-ones (letter: ask a; call: ask b), ask c')
    expect(some.notes.map(({ about }) => about)).toEqual(['when', 'some_branches'])
  })

  test('done again until it is right', () => {
    const again = drawn(`${all('userTask', 'write', 'check', 'fix', 'send')}${node('exclusiveGateway', 'ok', 'Good?')}${lines('write > check; check > ok; ok > fix : no; fix > check; ok > send : yes : isGood')}`)
    expect(shapeOf(again)).toBe('ask write, repeat good (ask check, choose good-2 (no: ask fix)), ask send')
    expect(again.notes).toEqual([{ step: 'good', about: 'until', text: 'isGood' }])
    const short = drawn(`${all('userTask', 'write', 'send')}${node('exclusiveGateway', 'ok', 'Good?')}${lines('write > ok; ok > write : no; ok > send : yes')}`)
    expect(shapeOf(short)).toBe('repeat good (ask write), ask send')
  })

  test('a way that goes back in the middle of another one is told', () => {
    const flow = drawn(`${all('userTask', 'a', 'b', 'c', 'd')}${node('exclusiveGateway', 'g', 'Right?')}${node('exclusiveGateway', 'h', 'Sure?')}${lines('a > b; b > g; g > a : no; g > c : yes; c > h; h > b : not sure; h > d : sure')}`)
    expect(flow.notes.filter(({ about }) => about === 'back')).toEqual([{ step: 'right', about: 'back', text: 'a' }, { step: 'sure', about: 'back', text: 'b' }])
    expect(shapeOf(flow)).toContain('ask d')
  })

  test('a way that jumps into another branch is told, and no step stands there twice', () => {
    const flow = drawn(`${all('userTask', 'a', 'b', 'c', 'd')}${node('exclusiveGateway', 'g', '')}${node('exclusiveGateway', 'h', '')}${lines('g > a : one; g > h : two; g > c : three; h > a : over; h > c : there; a > b; b > d; c > d')}`)
    expect(flow.notes.some(({ about }) => about === 'goes_on')).toBe(true)
    expect(flow.steps).toBe(6)
  })

  test('several starts are several triggers, and what nobody reaches is named', () => {
    const flow = drawn(`
      ${node('startEvent', 's1', 'By hand')}${node('startEvent', 's2', 'Each night', '<timerEventDefinition><timeCycle>0 0 2 * * ?</timeCycle></timerEventDefinition>')}${node('startEvent', 's3', 'Order', '<messageEventDefinition/>')}
      ${all('userTask', 'a', 'b', 'lost')}${node('subProcess', 'other', 'When it is late', '', 'triggeredByEvent="true"')}${lines('s1 > a; s2 > a; s3 > b; a > b; lost > a')}`)
    expect(flow.value.triggers).toEqual([{ id: 'by-hand', title: 'By hand', kind: 'manual' }, { id: 'each-night', title: 'Each night', kind: 'schedule' }, { id: 'order', title: 'Order', kind: 'event' }])
    expect(flow.notes).toEqual([{ step: null, about: 'not_reached', text: 'lost, When it is late' }, { step: null, about: 'time', text: '0 0 2 * * ?' }])
    expect(shapeOf(flow)).toBe('ask a, ask b')
  })
})

describe('one step', () => {
  test('waiting: a length, a moment, a message', () => {
    const timer = (kind: string, text: string) => `<timerEventDefinition><${kind}>${text}</${kind}></timerEventDefinition>`
    const flow = drawn(`${node('intermediateCatchEvent', 'a', 'Two days', timer('timeDuration', 'P2D'))}${node('intermediateCatchEvent', 'b', 'Until May', timer('timeDate', '2027-05-01T00:00:00Z'))}${node('receiveTask', 'c', 'Goods', '', 'messageRef="m"')}${lines('a > b; b > c')}`)
    expect(flow.value.steps).toMatchObject([{ kind: 'wait', for: '2d' }, { kind: 'wait', title: 'Until May' }, { kind: 'wait', event: 'goods-arrived' }])
    expect(flow.notes).toEqual([{ step: 'until-may', about: 'time', text: '2027-05-01T00:00:00Z' }])
  })

  test.each([['P2D', '2d'], ['PT48H', '2d'], ['P1DT12H', '36h'], ['PT90S', '90s'], ['P2W', '14d'], ['PT0S', null], ['P1M', null], ['P', null], ['5', null], ['P999999D', null]])('the length %s', (iso, ours) => {
    expect(ourDuration(iso)).toBe(ours)
  })

  test('what happens when a step fails or takes too long', () => {
    const flow = drawn(`
      ${all('userTask', 'approve', 'boss', 'end-it')}${all('serviceTask', 'pay', 'book')}
      <boundaryEvent id="late" attachedToRef="approve"><timerEventDefinition><timeDuration>PT48H</timeDuration></timerEventDefinition></boundaryEvent>
      <boundaryEvent id="wrong" attachedToRef="pay"><errorEventDefinition/></boundaryEvent>
      <boundaryEvent id="word" name="A call" attachedToRef="pay" cancelActivity="false"><messageEventDefinition/></boundaryEvent>
      ${lines('approve > pay; pay > book; late > boss; boss > pay; wrong > end-it')}`)
    expect(shapeOf(flow)).toBe('ask approve !(ask boss then continue), action pay !(ask end-it then continue), action book')
    expect(flow.value.steps).toMatchObject([{ give_up: '2d' }, {}, {}])
    expect(flow.notes).toEqual([{ step: 'pay', about: 'edge', text: 'A call, message' }])
  })

  test('for many things, a script, another procedure, one inside, and remarks', () => {
    const flow = drawn(`
      ${node('userTask', 'each', 'Look at a line', '<multiInstanceLoopCharacteristics isSequential="true"><loopCardinality>lines</loopCardinality></multiInstanceLoopCharacteristics>')}
      ${node('scriptTask', 'sum', 'Add up', '<script>sum = a + b</script>')}${node('callActivity', 'call', 'Check the customer', '', 'calledElement="credit"')}
      ${node('subProcess', 'pack', 'Pack it', `${all('userTask', 'box', 'label')}${node('endEvent', 'packed', '')}${lines('box > label; label > packed')}`)}
      <textAnnotation id="t"><text>Not on Sundays</text></textAnnotation><association id="x" sourceRef="t" targetRef="pack"/><textAnnotation id="u"><text>Old version</text></textAnnotation><dataObject id="d"/>
      ${lines('each > sum; sum > call; call > pack')}`)
    expect(shapeOf(flow)).toBe('each look-at-a-line (ask look-at-a-line-2), code add-up, workflow check-the-customer, ask box, ask label')
    expect(flow.value.steps).toMatchObject([{ at_once: 1 }, {}, {}, {}, {}])
    expect(flow.notes).toEqual([
      { step: 'look-at-a-line', about: 'many', text: 'lines' }, { step: 'add-up', about: 'code', text: 'sum = a + b' }, { step: 'check-the-customer', about: 'code', text: 'credit' }, { step: 'box', about: 'inside', text: 'Pack it' },
      { step: 'box', about: 'remark', text: 'Not on Sundays' }, { step: null, about: 'remark', text: 'Old version' },
    ])
  })
})

describe('a whole file', () => {
  test('several pools: each is a procedure with the name of its pool, and one calls the other', () => {
    const read = readBpmn(`<b:definitions xmlns:b="${SPACE}"><b:collaboration id="c"><b:participant id="x" name="Sales" processRef="p1"/><b:participant id="y" name="Sales" processRef="p2"/><b:participant id="z" name="Customer"/></b:collaboration>
      <b:process id="p1"><b:callActivity id="a" name="Ship" calledElement="p2"/></b:process><b:process id="p2"><b:task id="a" name="Pack"/></b:process><b:process id="p3" name="Nothing"/></b:definitions>`, { taken: new Set(['sales']) })
    expect(read).toMatchObject({ ok: true, flows: [{ id: 'sales-2', title: 'Sales', value: { steps: [{ kind: 'workflow', workflow: 'sales-3' }] } }, { id: 'sales-3', notes: [{ step: 'pack', about: 'anybody' }] }], left: [{ title: 'Nothing', why: 'no_steps' }] })
  })

  test('what is no drawing is refused with its reason', () => {
    expect(readBpmn('<a>')).toEqual({ ok: false, why: 'not_xml', line: 1 })
    expect(readBpmn('<!DOCTYPE a [<!ENTITY x "y">]><a/>')).toMatchObject({ ok: false, why: 'doctype' })
    expect(readBpmn('<a/>')).toEqual({ ok: false, why: 'no_bpmn' })
    expect(readBpmn(`<definitions xmlns="${SPACE}"/>`)).toEqual({ ok: false, why: 'no_process' })
    expect(readBpmn(Uint8Array.from([0x3c, 0xff, 0xff]))).toEqual({ ok: false, why: 'letters' })
    expect(readBpmn(new Uint8Array(10 * 1024 * 1024 + 1))).toEqual({ ok: false, why: 'too_large' })
  })

  test('words of any kind stay as they are, and a long one is cut', () => {
    const flow = drawn(`${node('userTask', 'a', '&lt;b&gt;Größe &amp; שלום 🙂&lt;/b&gt;')}${node('userTask', 'b', 'x'.repeat(300))}${node('userTask', 'c', '')}${lines('a > b; b > c')}`)
    const steps = flow.value.steps as Array<Record<string, string>>
    expect(steps[0]).toMatchObject({ id: 'b-große-b'.normalize('NFKD').replace(/\p{M}/gu, '').replace('ß', 'ss').replaceAll(/[^a-z-]/g, ''), title: '<b>Größe & שלום 🙂</b>' })
    expect([...steps[1]!.title!].length).toBe(200)
    expect(steps[2]).toEqual({ id: 'ask', kind: 'ask' })
  })

  test('more steps than a procedure may have', () => {
    const many = (count: number) => Array.from({ length: count }, (_, nth) => `n${nth}`)
    const chain = (count: number) => `${all('userTask', ...many(count))}${lines(many(count).slice(1).map((id, nth) => `n${nth} > ${id}`).join('\n'))}`
    expect(readBpmn(process(chain(200)))).toMatchObject({ ok: true, flows: [{ steps: 200 }], left: [] })
    expect(readBpmn(process(chain(201)))).toMatchObject({ ok: true, flows: [], left: [{ why: 'too_many_steps', steps: 201 }] })
    const start = performance.now()
    expect(readBpmn(process(chain(20_000)))).toMatchObject({ ok: true, left: [{ why: 'too_many_steps' }] })
    expect(performance.now() - start).toBeLessThan(5_000)
  })
})

describe('drawings that nobody would draw', () => {
  let state = 7
  const next = (below: number) => (state = (state * 48_271) % 2_147_483_647) % below
  const TYPES = ['userTask', 'serviceTask', 'exclusiveGateway', 'parallelGateway', 'inclusiveGateway', 'eventBasedGateway', 'endEvent', 'task', 'intermediateCatchEvent']

  test('200 of them: every step stands there once, every node is a step, a gateway, or named, and the file can be read', () => {
    for (let round = 0; round < 200; round++) {
      const count = 2 + next(24)
      const nodes = Array.from({ length: count }, (_, nth) => ({ id: `n${nth}`, type: nth === 0 ? 'startEvent' : TYPES[next(TYPES.length)]! }))
      const ways = new Set<string>()
      for (let nth = 0; nth < count - 1; nth++) if (next(10) > 0) ways.add(`n${nth} > n${nth + 1}`)
      for (let more = next(count); more > 0; more--) ways.add(`n${next(count)} > n${1 + next(count - 1)}`)
      const source = process(`${nodes.map(({ id, type }) => node(type, id, `Name ${id}`)).join('')}${ways.size > 0 ? lines([...ways].join('\n')) : ''}`)
      const read = readBpmn(source)
      if (!read.ok) throw new Error(source)
      for (const flow of read.flows) {
        const ids: string[] = []
        const titles = new Set<string>()
        walkSteps(flow.value as unknown as Workflow, (step) => { ids.push(step.id); titles.add(step.title) })
        expect(new Set(ids).size).toBe(ids.length)
        expect(ids.length).toBe(flow.steps)
        for (const note of flow.notes) if (note.step !== null) expect(ids).toContain(note.step)
        const lost = flow.notes.flatMap((note) => (note.about === 'not_reached' ? note.text.split(', ') : []))
        for (const { id, type } of nodes) if (!type.endsWith('Gateway') && type !== 'startEvent' && type !== 'endEvent') expect([id, titles.has(`Name ${id}`) || lost.includes(`Name ${id}`)]).toEqual([id, true])
        const path = filePath('workflows', flow.id)
        expect(unreadableBecause(path, bytesOfDraft(path, { id: flow.id, ...flow.value }))).toEqual([])
      }
    }
  }, 30_000)
})
