import { expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { approvalCondition, doorLine, doorWords, limitText, NOT_GIVEN, toolSentences, usedText } from '../one-agent.ts'
import { actionsText } from '../held-actions.ts'
import { coveredBy } from '../covered-by.ts'
import { canEnd, dollarsIn, effectOf, isByItself, stopCommand, type Limit, type OpenStop, type StopTarget, type Tool } from '../words.ts'

const en = textsOf('en')
const de = textsOf('de')
const plain = (text: string): string => text.replace(/\u00a0/g, ' ')
const LIMIT: Limit = { per: 'day', for: 'agent', currency: 'EUR', max: '5000.00', used: '499.50', workflow: null, until: null, isNear: false, isFull: false }
const CHANGE: NonNullable<Tool['change']> = { effect: 'reversible', undo: { id: 'cancel', title: 'Cancel a refund' }, approval: null, limits: [], noLimit: null }
const TOOL: Tool = { kind: 'action', id: 'book-refund', title: 'Book a refund', description: '', connection: 'ledgerly', account: null, also: [], isForHelpers: false, isRefused: false, change: CHANGE }
const said = (more: Partial<Tool>, change: Partial<typeof CHANGE> = {}) => toolSentences(en, { ...TOOL, change: { ...CHANGE, ...change }, ...more }).slice(1).join(' ')

test('what a small amount of money cost can still be read', () => {
  expect(['0', '0.0045', '0.00004', '1234.5'].map((usd) => plain(dollarsIn('en', usd)))).toEqual(['USD 0.00', 'USD 0.0045', 'USD 0.00004', 'USD 1,234.50'])
  expect(plain(dollarsIn('de', '1234.5'))).toBe('1.234,50 USD')
})

test('a limit in full sentences, for each window and for each of whom it counts', () => {
  expect(plain(limitText(en, LIMIT))).toBe('At most EUR 5,000.00 a day, for each agent.')
  expect(plain(limitText(de, LIMIT))).toBe('Höchstens 5.000,00 EUR am Tag, für jeden Agenten.')
  expect(limitText(en, { ...LIMIT, currency: null, max: '10', per: 'case', for: 'area' })).toBe('At most 10 times for each case, for the whole area together.')
  const all = (['hour', 'day', 'week', 'month', 'case'] as const).flatMap((per) => (['agent', 'workflow', 'person', 'area'] as const).map((of) => limitText(de, { ...LIMIT, per, for: of })))
  expect(new Set(all).size).toBe(20)
})

test('how much of a limit is used: of the one who used the most, and nothing for a limit of a case', () => {
  expect(plain(usedText(en, LIMIT)!)).toBe('EUR 499.50 of it is used.')
  expect(plain(usedText(en, { ...LIMIT, for: 'person' })!)).toBe('The person with the most has used EUR 499.50.')
  expect(plain(usedText(en, { ...LIMIT, for: 'workflow', workflow: 'mail' }, [{ id: 'mail', title: 'Refund by mail' }])!)).toBe('“Refund by mail” has used the most: EUR 499.50.')
  expect(usedText(en, { ...LIMIT, currency: null, used: '1', workflow: 'gone' })).toBe('“gone” has used the most: 1 time.')
  expect(usedText(en, { ...LIMIT, per: 'case', used: null })).toBeNull()
})

test('what an agent may do with a tool', () => {
  expect(toolSentences(en, { ...TOOL, kind: 'read', title: 'Read an invoice', change: null })).toEqual(['It may use “Read an invoice” to read in “ledgerly”.'])
  const several: Tool = { ...TOOL, kind: 'read', title: 'Ask about customers', also: [{ connection: 'crm', account: null }, { connection: 'support', account: 'desk' }], change: null }
  expect(toolSentences(en, several)).toEqual(['It may use “Ask about customers” to read in “ledgerly”, “crm”, and “support”, also with one question over several of them.'])
  expect(toolSentences(de, several)).toEqual(['Er darf mit „Ask about customers“ in „ledgerly“, „crm“ und „support“ lesen, auch mit einer Frage über mehrere davon.'])
  expect(toolSentences(en, { ...TOOL, kind: 'rule', title: 'Who approves', connection: null, change: null })).toEqual(['It may ask the rule “Who approves”.'])
  expect(toolSentences(en, TOOL)[0]).toBe('It may do “Book a refund” in “ledgerly”.')
  expect(said({})).toBe('“Cancel a refund” takes it back. Nobody has to say yes before.')
  expect(said({ isForHelpers: true }, { effect: 'compensated' })).toBe('Only its helpers use it. Afterwards, “Cancel a refund” can make up for it. Nobody has to say yes before.')
  expect(said({}, { effect: 'final', undo: null, approval: { when: 'always', by: 'finance-lead', people: 1, inParts: null, asBefore: null, neverBy: [] } })).toBe('That cannot be taken back. 1 person with the role “finance lead” has to say yes each time.')
  expect(said({}, { approval: { when: 'amount > 500', by: 'finance-lead', people: 2, inParts: null, asBefore: null, neverBy: [] } })).toBe('“Cancel a refund” takes it back. Each of 2 people with the role “finance lead” has to say yes under a condition.')
  const inParts = { over: '500.00', currency: 'EUR', withinMs: 30 * 86_400_000, same: ['${input.customerId}', '${run.caseId}'] }
  const small = { ...TOOL, change: { ...CHANGE, approval: { when: 'amount > 500', by: 'finance-lead', people: 1, inParts, asBefore: null, neverBy: [] } } }
  expect(plain(toolSentences(en, small).join(' '))).toEndWith('has to say yes under a condition. Small ones are added up too: when more than EUR 500.00 in 30 d would go out without a yes for the same customerId and ${run.caseId}, somebody is asked.')
  expect(plain(toolSentences(de, small).at(-1)!)).toBe('Auch kleine Beträge werden addiert: Wenn in 30 T. ohne ein Ja mehr als 500,00 EUR für dieselben Werte von customerId und ${run.caseId} hinausginge, wird jemand gefragt.')
  // where it goes, and for whom
  const placed = (asksFirst: boolean) => ({ ...TOOL, change: { ...CHANGE, approval: { when: 'amount > 500', by: 'finance-lead', people: 1, inParts: null, asBefore: { to: ['${input.iban}'], for: ['${input.supplierId}'], withinMs: 366 * 86_400_000, asksFirst }, neverBy: [] } } })
  expect(plain(toolSentences(en, placed(true)).join(' '))).toEndWith('has to say yes under a condition. Somebody is also asked when it goes somewhere else than before (iban) for the same supplierId. A place stays known for 366 d.')
  expect(plain(toolSentences(en, placed(false)).at(-1)!)).toBe('About the first one nobody is asked.')
  expect(plain(toolSentences(de, placed(false)).slice(-2).join(' '))).toBe('Jemand wird auch gefragt, wenn es für dieselben Werte von supplierId woandershin geht als bisher (iban). Ein Ziel bleibt 366 T. bekannt. Beim ersten Mal wird niemand gefragt.')
  // who is kept out, because it is about them: the field of the input, or an address as it is
  const kept = (neverBy: string[]) => ({ ...TOOL, change: { ...CHANGE, approval: { when: 'always', by: 'finance-lead', people: 1, inParts: null, asBefore: null, neverBy } } })
  expect(plain(toolSentences(en, kept(['${input.employee}', 'mia@acme.test'])).join(' '))).toEndWith('has to say yes each time. Not asked, because it is about them: whoever stands in “employee” and mia@acme.test.')
  expect(plain(toolSentences(de, kept(['${input.employee}'])).join(' '))).toEndWith('Nicht gefragt, weil es um sie geht: wer in „employee“ steht.')
  expect(said({}, { noLimit: 'It only sends a letter' })).toBe('“Cancel a refund” takes it back. Nobody has to say yes before. It has no limit, and this is the reason: It only sends a letter')
  // what no policy allows is not described as if it worked
  expect(toolSentences(en, { ...TOOL, isRefused: true })).toEqual(['It names “Book a refund”, but no policy allows it. Every call is refused.'])
  // a title cannot turn the sentence round
  expect(toolSentences(en, { ...TOOL, title: 'Pay \u202eback' })[0]).toBe('It may do “Pay [U+202E]back” in “ledgerly”.')
})

test('the condition of an approval is shown only when there is one', () => {
  const withApproval = (when: string): Tool => ({ ...TOOL, change: { ...CHANGE, approval: { when, by: 'finance-lead', people: 1, inParts: null, asBefore: null, neverBy: [] } } })
  expect([TOOL, { ...TOOL, change: null }, withApproval('always'), withApproval('amount > 500')].map(approvalCondition)).toEqual([null, null, null, 'amount > 500'])
})

test('before a stop is confirmed, it is said what becomes of the open runs', () => {
  const target = (covers: StopTarget['covers'], openRuns: number | null): StopTarget => ({ covers, id: 'x', name: 'x', openRuns })
  expect(effectOf(en, target('area', 1), 'pause')).toStartWith('1 open run waits where it is')
  expect(effectOf(en, target('area', 12), 'end')).toStartWith('12 open runs are ended now, and that cannot be taken back.')
  expect(effectOf(en, target('release', null), 'end')).toStartWith('Its open runs are ended now, and that cannot be taken back.')
  expect(effectOf(en, target('agent', 2), 'end')).toBe('Each run that comes to this agent is ended there, and that cannot be taken back. 2 runs are open in its workflows.')
  const covers = ['agent', 'workflow', 'release', 'tool', 'connection', 'model', 'area'] as const
  expect(covers.filter((one) => canEnd({ covers: one }))).toEqual(['agent', 'workflow', 'release', 'area'])
  // the same words for both forms would hide that one of them is final
  for (const texts of [en, de]) for (const one of covers.filter((each) => canEnd({ covers: each }))) for (const open of [null, 0, 1, 2]) if (one !== 'agent' || open !== null) expect(effectOf(texts, target(one, open), 'end')).not.toBe(effectOf(texts, target(one, open), 'pause'))
})

test('the command for the server has nothing in it that a shell would run', () => {
  const how = { form: 'pause', allowsReserve: false, reason: `It's $(rm x) \`y\` "z"\n--form end` } as const
  expect(stopCommand('finance', { covers: 'agent', id: 'refund-booker' }, how)).toBe(`bun run apps/agent-runtime/src/main.ts stops set --area 'finance' --agent 'refund-booker' --form pause --reason='It'\\''s $(rm x) \`y\` "z"\n--form end'`)
  expect(stopCommand('finance', { covers: 'area', id: null }, { ...how, form: 'end', reason: 'x' })).toBe(`bun run apps/agent-runtime/src/main.ts stops set --area 'finance' --form end --reason='x'`)
  expect(stopCommand('finance', { covers: 'connection', id: 'ledger' }, { ...how, until: '2027-01-10T05:00:00.000Z', reason: 'x' })).toEndWith(`--connection 'ledger' --form pause --until 2027-01-10T05:00:00.000Z --reason='x'`)
  expect(stopCommand('finance', { covers: 'model', id: 'big' }, { ...how, allowsReserve: true, reason: 'x' })).toEndWith(`--model 'big' --form pause --allows-reserve --reason='x'`)
})

test('what a stop covers has its title when the page knows it, and its id otherwise', () => {
  const names = new Map([['agent:refund-booker', 'Books refunds'], ['area:null', 'Finance']])
  expect(coveredBy(en, { covers: 'agent', id: 'refund-booker' }, names)).toBe('the agent “Books refunds”')
  expect(coveredBy(en, { covers: 'tool', id: 'refund-booker' }, names)).toBe('the tool “refund-booker”')
  expect(coveredBy(en, { covers: 'area', id: null }, names)).toBe('everything in the area “Finance”')
  expect(coveredBy(en, { covers: 'runtime', id: null }, names)).toBe('the whole Runtime')
  for (const covers of ['agent', 'workflow', 'release', 'tool', 'connection', 'model', 'area', 'run', 'runtime'] satisfies Array<OpenStop['covers']>) expect(coveredBy(de, { covers, id: 'x' })).toContain('x')
})

test('the actions that were at work: how many, and what became of each', () => {
  expect(actionsText(en, null)).toBeNull()
  expect(actionsText(en, { running: 0, done: 0, failed: 0, unknown: 0 })).toEqual({ summary: 'No action was at work when the stop came.', ends: [], isRunning: false })
  expect(actionsText(en, { running: 1, done: 2, failed: 0, unknown: 1 })).toEqual({ summary: '4 actions were at work when the stop came:', ends: ['1 is still running', '2 were done', '1 ended without anybody knowing how'], isRunning: true })
  expect(actionsText(en, { running: 0, done: 0, failed: 1, unknown: 0 })).toEqual({ summary: '1 action was at work when the stop came:', ends: ['1 failed: nothing happened'], isRunning: false })
})

test('the open door of an agent of another kit: its keys, how often it came, and what calls without a case mean', () => {
  expect(doorWords(en, { keys: 1, runs: 3, runsWithoutCase: 0 })).toEqual({ keys: '1 access key opens the door for it now.', runs: 'It began 3 runs through the door in the last 24 hours.', noCase: null })
  expect(doorWords(en, { keys: 2, runs: 1, runsWithoutCase: 1 })).toEqual({
    keys: '2 access keys open the door for it now.',
    runs: 'It began 1 run through the door in the last 24 hours.',
    noCase: {
      title: '1 call in the last 24 hours named no case',
      more: 'Each such call is a case of its own. Limits for a case do not hold for it, and its action is not checked against what the agent read before. Limits for the agent and for a day still hold. The program around the agent has to send the header Nexgile-Case with each request.',
    },
  })
  // nothing is valid and nothing came: it says so, and not "0 keys"
  expect(doorWords(en, { keys: 0, runs: 0, runsWithoutCase: 0 })).toEqual({ keys: 'No access key of it is valid now, so nothing of it comes in.', runs: 'It began no run through the door in the last 24 hours.', noCase: null })
  expect(doorWords(de, { keys: 1, runs: 2000, runsWithoutCase: 1500 })).toMatchObject({ keys: '1 Zugangsschlüssel öffnet ihm jetzt die Tür.', runs: 'Er hat in den letzten 24 Stunden 2.000 Läufe durch die Tür begonnen.', noCase: { title: '1.500 Aufrufe in den letzten 24 Stunden haben keinen Fall genannt' } })
})

test('the line of the list for the open door says the calls without a case only when there are some', () => {
  expect(doorLine(en, { keys: 1, runs: 1, runsWithoutCase: 0 })).toBe('1 new run through the open door in 24 hours')
  expect(doorLine(en, { keys: 1, runs: 12, runsWithoutCase: 5 })).toBe('12 new runs through the open door in 24 hours · 5 of them without a case')
  expect(doorLine(de, { keys: 0, runs: 0, runsWithoutCase: 0 })).toBe('0 neue Läufe durch die offene Tür in 24 Stunden')
})

test('what the governed level does not give has a sentence in each language, and none twice', () => {
  for (const texts of [en, de]) {
    const said = NOT_GIVEN.map((key) => texts.t(key))
    expect(new Set(said).size).toBe(6)
    for (const sentence of said) expect(sentence.length).toBeGreaterThan(40)
  }
  // the three things that the plan names first: its model, restarting where it stopped, and the case that its program names
  expect(en.t('agents.door.not.model')).toContain('does not see its model')
  expect(en.t('agents.door.not.steps')).toContain('nothing goes on where it stopped')
  expect(en.t('agents.door.not.case')).toContain('believes the case that the program names')
})


test('who stopped it: the Runtime has names of its own for what it does by itself, and they are no name of a person, of an access key or of a login on the server', () => {
  for (const by of ['server:came-again', 'server:identities', 'server:rounds', 'server:settings']) expect([by, isByItself(by)]).toEqual([by, true])
  for (const by of ['server:ada', 'key:rounds', 'rounds', 'came-again', '']) expect([by, isByItself(by)]).toEqual([by, false])
})
