/**
 * What the tools for the company map say to another AI tool (USE-8), in words that a model cannot misread. Pure, so that each sentence has a test.
 *
 * The first lines are short: what was found, which systems answered, how many rows. A model reads `text` or `structuredContent`, whichever its program gives it, so both say everything.
 * What people wrote in the map and what stands in a row are in tags that nothing in them can close, and beside them stands that they are data.
 */
import { MAP_MCP_LIMITS, MAP_ROWS_NOTE, MAP_SAID_NOTE, type MapMcpToolOutput } from '@nexgile/platform-client/company-map-mcp-tools'
import type { SpecsMcpErrorCode } from '@nexgile/platform-client/mcp-tools'
import type { DataAcrossReason, DataQuestionState } from '@nexgile/platform-client'
import { fromText, mapText, rowsInTags } from '@nexgile/shared/databases'
import { escapeUntrustedData } from '@nexgile/spec-model'
import type { PartRecord } from '../../company-map/across/asked.ts'
import type { ToldMap } from '../../company-map/across/told.ts'
import { oneLine } from '../../company-map/notes/saying.ts'
import { McpToolFailure } from '../errors.ts'

type Version = MapMcpToolOutput<'company_map_search'>['version']
type Searched = MapMcpToolOutput<'company_map_search'>
type Read = MapMcpToolOutput<'company_map_read'>
type Answered = MapMcpToolOutput<'data_ask'>
type Explained = MapMcpToolOutput<'data_explain'>
type Proposed = MapMcpToolOutput<'company_map_propose'>

const many = (n: number): string => n.toLocaleString('en-US')
export const count = (n: number, one: string, more = `${one}s`): string => `${many(n)} ${n === 1 ? one : more}`
export const seconds = (ms: number): number => Math.round(ms / 100) / 10
const inWords = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`)
/** Words of the map as data. */
const inMap = (lines: readonly string[]): string => `<untrusted_company_map>\n${escapeUntrustedData(lines.join('\n'))}\n</untrusted_company_map>`
/** Only whoever may ask every source reads its number: for everybody else it would say how much there is that they do not see. */
export const versionWords = (version: Version): string => (version === null ? 'company map, nothing approved yet' : `company map, ${version.number === null ? 'version of' : `version ${version.number} of`} ${version.at.slice(0, 16).replace('T', ' ')} UTC`)
const meansOf = ({ entry, title, means }: { entry: string; title: string; means: string | null }): string => `${oneLine(title)} (${entry})${means === null ? '' : `: ${oneLine(means)}`}`

// ---- looking ----

export const NOTHING_FOUND = 'Try other words, or the word that the company itself has for it. When nothing fits, tell the person that the company map does not know it, and do not guess what they mean.'
export function searchedText({ entries, more, version, next }: Omit<Searched, 'organisation' | 'note'>): string {
  if (entries.length === 0) return [`No entry of the company map fits (${versionWords(version)}).`, `Next: ${next}`].join('\n')
  return [
    `${count(entries.length, 'entry', 'entries')}, all approved (${versionWords(version)})${more > 0 ? `. ${many(more)} more fit less well` : ''}.`,
    inMap(entries.map(({ sources, noAnswerNow, ...one }) => `- ${meansOf(one)}${sources.length > 0 ? ` [in: ${sources.join(', ')}]` : ''}${noAnswerNow === undefined ? '' : ` No number for it now: ${oneLine(noAnswerNow)}`}`)),
    MAP_SAID_NOTE,
    `Next: ${next}`,
  ].join('\n')
}

/** What stands in the map for whoever asks with it: the tables in full, those that cannot be asked, and what people say about them. */
export const TOOLS_HERE = { ask: 'data_ask', finds: 'company_map_search finds what there is.' } as const
export const howToAsk = (told: ToldMap): { rules: string; tables: string } => ({ rules: told.rules, tables: cutWords(mapText({ ...told, rules: '', notes: { items: notesOf(told), isMore: told.notes.isMore } }, TOOLS_HERE), MAP_MCP_LIMITS.askChars) })
const notesOf = ({ notes }: ToldMap): Parameters<typeof mapText>[0]['notes']['items'] =>
  notes.items.map(({ id, table, term, note, person, at, entry, stopped }) => ({ id, kind: term === null ? 'table' : 'term', about: term ?? table ?? '', note, by: person, at: at.toISOString(), fits: true, ...(entry !== undefined && { entry }), ...(stopped !== undefined && { stopped }) }))
const cutWords = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max).toWellFormed()}…\n</untrusted_company_map>\nThe rest is left out. Read fewer entries at once.`)

export function readText({ entries, notFound, ask, version, next }: Omit<Read, 'organisation' | 'note'>): string {
  const lines = entries.map(({ says, leftOut, responsible, approvedAt, noAnswerNow, sources, ...one }) => [
    meansOf(one),
    ...(noAnswerNow === undefined ? [] : [`There is no number for it now: ${oneLine(noAnswerNow)}`]),
    `${sources.length > 0 ? `In: ${sources.join(', ')}. ` : ''}Approved ${approvedAt.slice(0, 10)}.${responsible === null ? '' : ` Responsible: ${oneLine(responsible)}.`}`,
    JSON.stringify(says),
    ...(leftOut === undefined ? [] : [leftOut]),
  ].join('\n'))
  return [
    entries.length === 0 ? 'None of these is in the company map for this person.' : `${count(entries.length, 'entry', 'entries')}, approved (${versionWords(version)}).`,
    ...(entries.length === 0 ? [] : [inMap([lines.join('\n\n')]), MAP_SAID_NOTE]),
    ...(notFound.length > 0 && entries.length > 0 ? [`Not in the company map for this person: ${notFound.join(', ')}.`] : []),
    ...(ask ? [`How to ask with data_ask. ${ask.rules}`, ask.tables] : []),
    `Next: ${next}`,
  ].join('\n\n')
}

// ---- asking ----

export interface Shown { from: number; parts: number }
export function answeredText(answer: Omit<Answered, 'organisation' | 'note'>, { from, parts }: Shown): string {
  const { sources, from: systems, rows, of, columns, page, facts, say, uses, version, next } = answer
  const units = columns.flatMap(({ name, unit }) => (unit === null ? [] : [`${oneLine(name)} is in ${oneLine(unit)}`]))
  const approved = columns.flatMap(({ name, number }) => (number === null ? [] : [`${oneLine(name)} is ${number}, as the company approved it`]))
  const said = [
    ...(units.length > 0 ? [`Units: ${units.join(', ')}.`] : []),
    ...(approved.length > 0 ? [`Checked: ${approved.join(', ')}.`] : []),
    ...(say.length > 0 ? ['Say beside the numbers:', ...say.map((one) => `- ${oneLine(one)}`)] : []),
    ...(systems.length > 0 ? ['Where it comes from:', ...systems.map((one) => `- ${fromText(one)}`)] : []),
    ...(facts.length > 0 ? ['Worked out from all rows:', ...facts.map((one) => `- ${oneLine(one)}`)] : []),
    ...(uses.length > 0 ? ['Out of the company map:', ...uses.map((one) => `- ${meansOf(one)}`)] : []),
  ]
  const table = rows.length === 0 ? null : rowsInTags(sources.join(', '), { columns, rows }, { rows: MAP_MCP_LIMITS.rows, rowChars: MAP_MCP_LIMITS.rowChars * 2 })
  return [
    `${sources.join(', ')} · ${count(parts, 'part')} · ${answer.seconds} s\n${of.isCut ? `The first ${many(of.rows)} rows, and there are more` : count(of.rows, 'row')}${rows.length < of.rows ? `, here ${many(from + 1)} to ${many(from + rows.length)}` : ''} (${versionWords(version)}, asked ${answer.askedAt.slice(0, 16).replace('T', ' ')} UTC)`,
    ...(said.length > 0 ? [inMap(said)] : []),
    ...(table === null ? [] : [table.text, MAP_ROWS_NOTE]),
    ...(page === null ? [] : [`The next page: the same question with page ${page}.`]),
    `Next: ${next}`,
  ].join('\n\n')
}
export const NO_ROW = 'No row fits. Look whether a condition is wrong before you say that there are none.'
export const CUT = 'There are more rows than one question gives. Do not count or add up these: ask for the sum or the count.'
export const DIFFERS = 'Two systems do not say the same about something here. Tell the person both values and which one counts, as it stands below, and who can decide it where nobody has.'
export const answeredNext = (question: string, rows: number): string =>
  `${rows === 0 ? `${NO_ROW} ` : ''}Take sums and differences from facts, or ask for them, and do not work one out yourself. data_explain with question ${question} says how it was worked out.`

const NO_NUMBER = ' So there is no number. Tell the person why, and give none out of the other systems alone, out of a file or from memory.'
const CODES: Readonly<Record<DataAcrossReason, SpecsMcpErrorCode>> = {
  not_understood: 'invalid_input', not_possible: 'conflict', too_much: 'limit_reached', part: 'unavailable', rights: 'forbidden', map_changed: 'conflict', no_partner: 'conflict', no_room: 'unavailable', stopped: 'conflict', lost: 'unavailable', failed: 'unavailable',
}
const THEN: Readonly<Partial<Record<DataAcrossReason, string>>> = { not_understood: ' Put it right and ask again, twice at most.', part: NO_NUMBER, rights: NO_NUMBER, failed: NO_NUMBER, lost: NO_NUMBER }
/** There is no answer. The message names the system and the reason, and never half a number. */
export function noAnswer({ id, state, reason, message }: { id: string; state: DataQuestionState; reason: DataAcrossReason | null; message: string | null }): McpToolFailure {
  if (state === 'ok') return new McpToolFailure('conflict', 'This question was asked already, and its rows are not kept. Ask it once more.')
  const why = reason ?? 'failed'
  const code = why === 'part' && state === 'over_limit' ? 'limit_reached' : CODES[why]
  return new McpToolFailure(code, `${message ?? 'The question has no answer.'}${THEN[why] ?? ''}`, { question: id, reason: why })
}
export const TOOK_TOO_LONG = (limit: number): McpToolFailure => new McpToolFailure('timeout', `The question took longer than ${limit} seconds, so it was stopped.${NO_NUMBER} Ask for less: a shorter time, fewer groups.`)
export const TOO_MANY_AT_ONCE = new McpToolFailure('rate_limited', 'This app asks several questions at once already, and this one waited for a minute. Ask it again when one of them has answered.', { retryAfterSeconds: 10 })
export const SIGNED_OUT = new McpToolFailure('forbidden', `The person took this app's right back, or may not ask any more, so the question was stopped.${NO_NUMBER}`)

/** How far a question is, for whoever waits: who has answered, and who is being asked. Names of systems that this person may ask, and nothing of a row. */
export function partsWords(parts: readonly Pick<PartRecord, 'name' | 'state'>[]): string {
  const named = (states: readonly PartRecord['state'][]): string[] => [...new Set(parts.filter(({ state }) => states.includes(state)).map(({ name }) => oneLine(name)))]
  const asked = named(['running'])
  const answered = named(['ok']).filter((name) => !asked.includes(name))
  const waits = named(['waiting']).filter((name) => !asked.includes(name) && !answered.includes(name))
  const said = [
    ...(answered.length > 0 ? [`${inWords(answered)} answered.`] : []),
    ...(asked.length > 0 ? [`${inWords(asked)} ${asked.length === 1 ? 'is' : 'are'} being asked.`] : []),
    ...(waits.length > 0 ? [`${inWords(waits)} ${waits.length === 1 ? 'comes' : 'come'} after that.`] : []),
  ]
  return said.length === 0 ? 'The question is being looked at.' : asked.length === 0 && waits.length === 0 ? `${said.join(' ')} The rows are being put together.` : said.join(' ')
}
export const WAITS_FOR_PLACE = 'Other questions of this app are being answered first.'

const PART_STATES: Readonly<Record<PartRecord['state'], string>> = { waiting: 'was not asked', running: 'is being asked', ok: 'answered', refused: 'was not asked', over_limit: 'was not asked, because it is over a limit', failed: 'gave no answer', stopped: 'was stopped' }
interface PartSeen { id: string; connection: { name: string } | null; title: string | null; waitsFor: string | null; by: string | null; state: PartRecord['state']; message: string | null; rows: number | null; keys: number | null; ms: number | null; isAddedUp: boolean; isExtra?: true | undefined }
/** Each step in the order in which it was asked. */
export function stepsOf(parts: readonly PartSeen[], together: { ms: number } | null): string[] {
  const placeOf = new Map(parts.map(({ id }, index) => [id, index + 1]))
  return [
    ...parts.map(({ connection, title, waitsFor, by, state, message, rows, keys, ms, isAddedUp, isExtra }) => {
      if (connection === null) return 'A system that this person may not ask any more was asked for a part.'
      const before = waitsFor === null ? undefined : placeOf.get(waitsFor)
      const forKeys = before === undefined ? '' : `, only for ${keys === null ? 'the keys' : count(keys, 'key')} of step ${before}${by === null ? '' : `, by ${oneLine(by)}`}`
      const gave = [...(rows === null ? [] : [count(rows, isAddedUp ? 'row, added up there' : 'row', isAddedUp ? 'rows, added up there' : 'rows')]), ...(ms === null ? [] : [`${seconds(ms)} s`])]
      return `${oneLine(connection.name)} ${PART_STATES[state]}${title === null ? '' : ` about ${oneLine(title)}${isExtra ? ', only to see which rows have no partner' : ''}`}${forKeys}${gave.length > 0 ? `: ${gave.join(', ')}` : ''}.${message === null ? '' : ` ${oneLine(message)}`}`
    }),
    ...(together === null ? [] : [`A program of Nexgile put the rows together in ${seconds(together.ms)} s. No model added up anything.`]),
  ]
}
export function explainedText({ title, asked, askedAt, state, why, version, uses, steps, rows, next }: Omit<Explained, 'organisation' | 'note' | 'question'>): string {
  return [
    `${state === 'ok' ? `Answered with ${count(rows ?? 0, 'row')}` : `No answer (${state})`}, asked ${askedAt.slice(0, 16).replace('T', ' ')} UTC (${versionWords(version)}).`,
    ...(why === null ? [] : [why]),
    inMap([
      `What was asked: ${oneLine(title)}`, asked, '', 'How:', ...steps.map((step, index) => `${index + 1}. ${step}`),
      ...(uses.length > 0 ? ['', 'What the company map said then:', ...uses.map(({ says, changedSince, ...one }) => `- ${meansOf(one)}${changedSince ? ' It says something else today, or does not count any more.' : ''}\n  ${JSON.stringify(says)}`)] : []),
    ]),
    MAP_SAID_NOTE,
    `Next: ${next}`,
  ].join('\n\n')
}

// ---- proposing ----

export function proposedText({ proposals, link, next }: Omit<Proposed, 'organisation'>): string {
  const waits = proposals.filter(({ became }) => became === 'waits').length
  const became = { waits: 'waits for a person', same: 'stands there already', not_taken: 'not taken' } as const
  return [
    `${waits === 0 ? 'Nothing new waits' : `${count(waits, 'proposal waits', 'proposals wait')} for a person, and nothing counts yet`}.`,
    inMap(proposals.map(({ title, entry, became: how, why }) => `- ${oneLine(title)}${entry === null ? '' : ` (${entry})`}: ${became[how]}${why === undefined ? '' : `. ${oneLine(why)}`}`)),
    `Next: ${next}`,
    `Where they decide: ${link}`,
  ].join('\n')
}
