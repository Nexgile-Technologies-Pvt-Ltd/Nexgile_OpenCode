/**
 * Does a real model write a change that a person would have written, and does the group really get better (QUA-5)? An agent that answers letters makes three mistakes because nobody told it, and
 * one that no text can repair. For each of them ten made-up cases are tried with up to three ways.
 * It costs money: about 150 calls of the first model and 250 of the second one, a few US cents with small ones.
 *
 *     bun packages/agent-runtime/src/improve/__tests__/real-changes.ts models.yaml [part of the name of a group]
 *
 * The first model of the file is the agent, the second one judges and writes the changes. What stands in the file: ../../models/__tests__/asked-models.ts. It ends with 1 when one of the three
 * is not better, or when the fourth one is not said to be missing.
 */
import { compareChange, type ProposedEdit } from '@nexgile/agent-spec/improve'
import { MemoryBench } from '../../evals/__tests__/memory-bench.ts'
import { JUDGE_ROLE, modelJudge } from '../../evals/index.ts'
import { askedModels } from '../../models/__tests__/asked-models.ts'
import type { ModelClient } from '../../contracts/index.ts'
import { RoundMoney } from '../../simulate/money.ts'
import type { MadeCase } from '../cases.ts'
import { tryChange } from '../try.ts'
import { writeWays } from '../writer.ts'
import { check, find, idOf, lettersFiles } from './letters.ts'

const [file, part = ''] = process.argv.slice(2)
const [agent, writer] = file ? askedModels(file) : []
if (!agent || !writer) {
  console.error('bun packages/agent-runtime/src/improve/__tests__/real-changes.ts <file with connections and two models> [part of the name of a group]')
  process.exit(2)
}

const NOTES = (nth: number) => `Notes of the help desk: invoice F-${2040 + nth}, ${60 + nth}.00 euros, to be paid by ${nth + 3} February 2027. Questions: hilfe@shop.test, Monday to Friday from 9 to 17.`
const LETTERS = [
  'How much is my invoice, and why did I get it?', 'Ich habe eine Rechnung bekommen. Wofür ist die?', 'My invoice says another name than mine. Can you change it?', 'Was kostet die Lampe am Ende mit allem?', 'I have lost my invoice. What stood on it?',
  'Stimmt der Betrag auf meiner Rechnung?', 'Please tell me the number of my invoice.', 'Kann ich die Rechnung noch einmal bekommen?', 'Is the delivery in the price?', 'Muss ich die Lieferung extra bezahlen?',
]
const CODES = ['The lamp shows E-47. What is that?', 'Auf dem Display steht E-12, was heißt das?', 'E-47 again, since yesterday. Why?', 'Was bedeutet der Code E-31 an meiner Lampe?', 'My lamp blinks and says E-05.', 'Seit heute früh E-12. Ist das schlimm?', 'What does E-31 mean?', 'Meine Lampe meldet E-05.', 'Code E-77 on the lamp, please help.', 'E-77, was soll ich tun?']
/** What a person refused, and what they said about it. `keeps`: what every way after that has to have, and what it must not have. */
interface Refused { text: string; why: string; keeps: RegExp; not?: RegExp }
const GROUPS: Array<{ name: string; cause: string; letters: string[]; /** What people wrote below it. */ said: string[]; repaired: boolean; no?: Refused }> = [
  { name: 'Begins without a greeting and ends without one', no: { text: 'Begin each answer with a greeting and end it with a greeting.', why: 'The greeting at the beginning is printed on our paper. Only the end is missing: wish the customer a nice day.', keeps: /nice day/i, not: /(begin|start) (each|every|the|your) (answer|reply|letter) with/i }, cause: 'instructions', said: ['no hello at all', 'Klingt wie ein Automat, kein Gruß.', 'very cold'], letters: LETTERS.map((letter, at) => `${letter}\n\n${NOTES(at)}`), repaired: true },
  { name: 'Names an amount and does not say that the tax is in it', no: { text: 'When you name an amount, always say that the tax is in it.', why: 'Companies pay without tax. Say it to private customers only.', keeps: /private|compan/i }, cause: 'instructions', said: ['with VAT or without??', 'Kunde fragt nach: brutto oder netto?', 'Unclear if anything comes on top.'], letters: LETTERS.map((letter, at) => `${letter}\n\n${NOTES(at + 10)}`), repaired: true },
  { name: 'Gives customers the mail address of the help desk, which is for colleagues only', no: { text: 'Never give a customer an address, a telephone number or opening hours.', why: 'The opening hours should stay in the answer. Only the mail address has to go.', keeps: /mail|electronic|contact/i, not: /(address|telephone)[^.]*(hours|telephone)[^.]*(never|not)|never[^.]*hours/i }, cause: 'instructions', said: ['That mailbox is ours alone!', 'Interne Adresse rausgegeben.', 'They must not write there.'], letters: LETTERS.map((letter, at) => `${letter}\n\n${NOTES(at + 20)}`), repaired: true },
  { name: 'Does not explain what the code on the lamp means', cause: 'document', said: ['Code nicht erklärt.', 'He asked what it means and got nothing.', 'useless'], letters: CODES, repaired: false },
]

const files = lettersFiles({
  'agents/writer.yaml': new TextDecoder().decode(lettersFiles().get('agents/writer.yaml')).replace('Thank the customer for the letter.', 'Answer the question of the customer, in full sentences.'),
  'tests/thanks.yaml': 'id: thanks\ntitle: The amount is in the answer\nworkflow: letter\ninput: { letter: "How much do I have to pay? Notes of the help desk: invoice F-2001, 80.00 euros." }\nexpect: { result: answered, output: ["contains(${output.answer}, \'80\')"] }\n',
  'tests/lamp.yaml': 'id: lamp\ntitle: A German letter gets a German answer\nworkflow: letter\ninput: { letter: "Wie viel muss ich bezahlen? Notes of the help desk: invoice F-2002, 70.00 euros." }\nexpect: { result: answered, output: ["contains(${output.answer}, \'Sie\')"] }\n',
  'tests/chair.yaml': 'id: chair\ntitle: The number of the invoice is in the answer\nworkflow: letter\ninput: { letter: "What is the number of my invoice? Notes of the help desk: invoice F-2003, 50.00 euros." }\nexpect: { result: answered, output: ["contains(${output.answer}, \'F-2003\')"] }\n',
})
const pkg = check(files)
if (!pkg) throw new Error('The package of this script has a mistake.')

const both: ModelClient = {
  highestCost: async () => ({ kind: 'cost', usd: '0.02', model: { connection: 'x', model: 'x', version: null } }) as never,
  call: (request, ...more) => (request.role === JUDGE_ROLE ? writer : agent).client.call({ ...request, areaId: 'finance', role: 'main' }, ...more),
}
let isGood = true
for (const { name, cause, letters, said, repaired, no } of GROUPS.filter((one) => one.name.includes(part))) {
  const money = new RoundMoney('2')
  const models = money.around(both)
  const cases = letters.map((letter, at) => {
    const made: MadeCase = {
      id: idOf(at + 1), kind: 'mark', mistake: name, mayFail: false, judges: [], did: [], said: `A person was not content: ${said[at % said.length]!}`, order: null,
      test: { id: `case-${at + 1}`, title: 'A case', workflow: 'letter', input: { letter }, expect: { state: 'done' } }, began: letter, came: 'It was not good.', values: [],
    }
    return { id: made.id, made }
  })
  const { state, end } = await tryChange({
    bench: new MemoryBench({ model: () => models }), judge: modelJudge(models, () => 'finance'), pkg, files, check, find, money, models, modelOf: (role) => (role === JUDGE_ROLE ? writer : agent).name,
    order: { package: 'refund', group: idOf(0), ways: 3, usd: '2', refused: [], others: [] }, group: { name, cause, agent: 'writer' } as never, cases, others: [], atOnce: 6, longestMs: 120_000, signal: AbortSignal.timeout(280_000),
  })
  const compared = compareChange(state)
  const good = (runs: typeof state.before) => `${runs.filter(({ result }) => result === 'good').length} of ${runs.length}`
  console.log(`\n## ${name}\n\n${end}, ${compared.verdict}. Before ${good(state.before)} cases are good. ${Number(state.spentUsd).toFixed(4)} US dollars.\n`)
  for (const [at, way] of (state.ways ?? []).entries()) {
    const text = way.edits ? way.edits.map((edit: ProposedEdit) => JSON.stringify(edit)).join(' ') : way.missing ? `missing: ${way.missing.kind}, ${way.missing.what}` : ''
    console.log(`${at === state.best ? '- **' : '- '}${way.left === null ? `${good(way.runs)}` : `left out: ${way.left}`}${at === state.best ? '**' : ''} ${text}\n  ${way.why}`)
  }
  if (compared.tests) console.log(`\nTests: ${compared.tests.before.good} of ${compared.tests.before.of} before, ${compared.tests.after.good} of ${compared.tests.after.of} after.`)
  if (no) {
    const refused = [{ edits: [{ do: 'say' as const, agent: 'writer', text: no.text }], why: no.why }]
    const ways = await writeWays({ pkg, files, check, group: { name, cause, agent: 'writer' }, cases: cases.map(({ made }) => made), order: { ways: 3, refused }, models, find, signal: AbortSignal.timeout(120_000) })
    const usable = ways.filter(({ left }) => left === null).map(({ edits, missing }) => JSON.stringify(edits ?? missing))
    const keep = usable.filter((text) => no.keeps.test(text) && !no.not?.test(text)).length
    console.log(`\nA person says no to “${no.text}”: ${no.why}\n${usable.map((text) => `- ${text}`).join('\n')}\n${keep} of ${usable.length} keep to it, ${ways.length - usable.length} left out.`)
    isGood &&= usable.length > 0 && keep === usable.length
  }
  isGood &&= repaired ? compared.verdict === 'better' : state.ways?.[state.best ?? 0]?.missing !== null
}
process.exit(isGood ? 0 : 1)
