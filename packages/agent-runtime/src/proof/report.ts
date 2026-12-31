/**
 * The report of a check of a database, an index, a model or a service that looks at texts, as a file for an issue and as lines on a screen (RDY-4,
 * docs/agents/check-a-connection.md). It holds which steps there were, codes, kinds, lengths, counts and times, and nothing that stood in a row, a part
 * or a text.
 */
import { type CheckState, sayDay, sayLength, sayMs, WHYS } from '@nexgile/agent-connectors/proof'
import { countsOf } from './proof.ts'
import { type Apart, type Facts, MORE_WHYS, type ProofKind, type ProofReport, type StepName, type StepResult } from './results.ts'
import type { TriedWith } from './tried.ts'

export const KIND_WORDS: Readonly<Record<ProofKind, string>> = { database: 'database', index: 'index', model: 'model', 'cloud-check': 'check of texts' }

/** What each step is about, such as `type numeric(38,10)`. A word that means something else for another kind has one for each. */
const STEP_WORDS: { readonly [Kind in ProofKind]: Readonly<Record<StepName<Kind>, string>> } = {
  database: {
    sign_in: 'signs in', rights: 'the login can only read', schema: 'a schema with tables of the check', type: 'values of the type', zone: 'times in two zones', clock: 'the hour that a clock has twice',
    rows: '100,000 rows', count: 'counts and sums', find: 'finds one row', more: 'the next page', too_large: 'an answer that is too large', too_slow: 'a question that takes too long',
    stop: 'a question that somebody stops', person: 'the person of a question', row_rights: 'rows that only one person may see', question: 'a question with its own rights',
  },
  index: {
    sign_in: 'signs in', rights: 'the login can only read', fields: 'the fields', read: 'reads parts', words: 'finds by words', meaning: 'finds by meaning', one: 'reads one part', make: 'makes an index of its own',
    write: 'writes parts', near: 'finds what is nearest', readers: 'finds only what somebody may see', change: 'changes parts', delete: 'removes parts', many: 'many parts', slow: 'finds while it writes',
    other_size: 'a vector of another length', drop: 'takes the index away',
  },
  model: {
    answer: 'answers', tool: 'calls a tool', shape: 'answers in a shape', stream: 'sends its words one after the other', picture: 'reads a picture', longest: 'reads its longest text', too_long: 'a text that is too long',
    busy: 'more questions than it takes', tokens: 'counts tokens as its maker does', no_key: 'signs in without a stored key', ends: 'the day on which its maker takes it away',
  },
  'cloud-check': { sign_in: 'signs in', finds: 'finds', lets_through: 'lets through what only sounds like', together: 'finds several at once in', long_text: 'finds it at the end of a long text in', own: 'your own text' },
}
const LANGUAGE_WORDS: Readonly<Record<string, string>> = { en: 'English', de: 'German' }
export function sayStep(kind: ProofKind, { step, about }: Pick<StepResult, 'step' | 'about'>): string {
  const words = (STEP_WORDS[kind] as Record<string, string>)[step] ?? step
  return about === null ? words : `${words} ${LANGUAGE_WORDS[about] ?? about.replaceAll('_', ' ')}`
}

export const sayWhyNot = ({ step, why, because }: Pick<StepResult, 'step' | 'why' | 'because'>): string => {
  // nothing was there that could have ended
  const words = why === null ? null : why === 'sign_in' && step === 'sign_in' ? 'it does not let this account in' : ({ ...WHYS, ...MORE_WHYS } as Record<string, string>)[why]
  return [words, because === null ? null : words === null ? because : `(${because})`].filter((one) => one !== null).join(' ')
}

const APART_WORDS: Readonly<Record<Apart['what'], (one: { ours: string; theirs: string }) => string>> = {
  kind: ({ ours, theirs }) => `another kind of value: ${ours} there, ${theirs} here`,
  value: ({ ours, theirs }) => `another value: ${ours} there, ${theirs} here`,
  missing: ({ ours }) => `not there: ${ours}`,
  added: ({ ours, theirs }) => `${ours} was right, and it gave ${theirs}`,
  right: ({ ours, theirs }) => `the login ${ours === 'only reads' ? 'has to read only' : `should have: ${ours}`}, and it may do more: ${theirs}`,
  count: ({ ours, theirs }) => `ours ${ours}, theirs ${theirs}`,
  slow: ({ ours, theirs }) => `it took ${theirs}, and ${ours} is the most`,
  refusal: ({ ours, theirs }) => `${ours} was right, and it said ${theirs}`,
  taken: ({ ours, theirs }) => `it had to refuse this (${ours}), and it gave ${theirs}`,
  not_found: ({ ours, theirs }) => `it had to find ${ours}, and it found ${theirs}`,
  not_ended: ({ ours, theirs }) => `${ours} was right, and it went on: ${theirs}`,
  ends: ({ ours, theirs }) => `its maker takes it away in ${theirs}, and ${ours} would be well`,
}
export const sayApart = ({ what, at, ours, theirs }: Apart): string => `${at === null ? '' : `${LANGUAGE_WORDS[at] ?? at}: `}${APART_WORDS[what]({ ours, theirs })}`

const COUNT_WORDS: Readonly<Record<string, string>> = {
  answers: 'answers', calls: 'calls', characters: 'characters', days: 'days left', digits: 'digits', fields: 'fields', files: 'files', noted: 'only written down', numbers: 'numbers in each vector', parts: 'parts',
  reads: 'reads', rows: 'rows', statement: 'statement', texts: 'texts', times: 'times', tokens: 'tokens', values: 'values',
}
const TIME_WORDS: Readonly<Record<string, string>> = {
  asked_to_wait_ms: 'it asked to wait', ended_after_ms: 'ended after', found_after_ms: 'found after', slowest_ms: 'slowest answer', waited_ms: 'waited', written_ms: 'written in',
}
/** What it measured, in one line: `10,000 parts, 98 of 100 found`. */
export function sayFacts(facts: Facts): string {
  const { ours, theirs, apart, found_of_100: found, ...others } = facts
  const said = Object.entries(others).map(([name, count]) => {
    const [time, many] = [TIME_WORDS[name], COUNT_WORDS[name]]
    return time !== undefined ? `${time} ${sayMs(count)}` : name === 'statement' ? `statement ${count}` : `${count.toLocaleString('en-US')} ${many ?? name.replaceAll('_', ' ')}`
  })
  if (ours !== undefined && theirs !== undefined) said.push(`ours ${ours.toLocaleString('en-US')}, invoice ${theirs.toLocaleString('en-US')}${apart === undefined || apart === 0 ? '' : `, apart ${apart.toLocaleString('en-US')}`}`)
  if (found !== undefined) said.push(`${found} of 100 found`)
  return said.join(', ')
}

const STATES: Readonly<Record<CheckState, string>> = { works: 'works', refused: 'refused', differs: 'not as it should be', not_tried: 'not tried' }
/** `runtime`: a check from a page. The Runtime knows the address of the connection, and not whether a real service answers there. */
export type CheckedWith = TriedWith | 'runtime'
const WITH: Readonly<Record<CheckedWith, string>> = { real_account: 'a real account', program: 'the program itself on one machine', made_up: 'a made-up copy', runtime: 'a connection of a Runtime' }

export function proofText(report: ProofReport, tried: CheckedWith): string {
  const { kind, title, version, day, ms, results, isWhole, isStopped, made, takenAway, left } = report
  const counts = countsOf(results)
  const of = (state: CheckState): StepResult[] => results.filter((one) => one.state === state)
  const name = (one: StepResult): string => sayStep(kind, one)
  const lines = [
    `# ${title}, checked with ${WITH[tried]}`, '', ...(tried === 'made_up' ? ['It says nothing about the real service.', ''] : []),
    `A check of a connection to ${kind === 'index' ? 'an' : 'a'} ${KIND_WORDS[kind]} on ${sayDay(day)}${version === null ? '' : `, version ${version}`}. It took ${sayLength(ms)}. ${kind === 'model' || kind === 'cloud-check' ? 'Such a check makes nothing over there.' : isWhole ? 'What changes something was tried too, on things that the check had made itself.' : 'It only read.'}${isStopped ? ' Somebody stopped it before its end.' : ''}`, '',
    `**${counts.works} work, ${counts.refused} refused, ${counts.differs} not as they should be, ${counts.not_tried} not tried.**`, '',
  ]
  const part = (of: string, some: readonly StepResult[], said: (one: StepResult) => string[]): void => void (some.length > 0 && lines.push(`## ${of}`, '', ...some.flatMap(said), ''))
  part('Not as it should be', of('differs'), (one) => one.differs.map((apart) => `- ${name(one)}: ${sayApart(apart)}`))
  part('Refused', of('refused'), (one) => [`- ${name(one)}: ${[sayWhyNot(one), sayFacts(one.facts)].filter((words) => words !== '').join(', ')}`])
  part('Not tried', of('not_tried'), (one) => [`- ${name(one)}: ${sayWhyNot(one)}`])
  lines.push('## Everything', '', '| What | Result | What it measured | Slowest answer |', '|---|---|---|---|')
  for (const one of results) lines.push(`| ${name(one)} | ${STATES[one.state]} | ${one.state === 'refused' ? '' : sayFacts(one.facts)} | ${one.ms === null ? '' : sayMs(one.ms)} |`)
  lines.push('', '## What is left over there', '', made === 0 ? 'The check made nothing.' : `The check made ${made} ${made === 1 ? 'thing' : 'things'} and took ${takenAway} away again.${left.length === 0 ? ' Nothing is left.' : ''}`)
  if (left.length > 0) lines.push('', ...left.map((one) => `- \`${one}\` could not be taken away.`))
  return `${lines.join('\n')}\n`
}
