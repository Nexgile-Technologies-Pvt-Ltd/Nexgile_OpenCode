/**
 * The third source of `draft-map` (ONT-4): written procedures become drafts of rules, each with the sentence that it comes from. The
 * documents are given as text, and a model reads them, so nothing is sent before `--yes`.
 *
 *     draft-map --document refunds.txt                                                            how long it is, and what stands beside the text
 *     draft-map --document refunds.txt --models models.yaml --area finance --out map.json         what a draft would cost
 *     draft-map --document refunds.txt --models models.yaml --area finance --out map.json --yes
 */
import { readFileSync, statSync } from 'node:fs'
import { basename } from 'node:path'
import { parseArgs } from 'node:util'
import type { OpenPoint } from '@nexgile/agent-ontology/entry'
import { draftFromDocuments, emptyDocumentProgress, estimateDocuments, placeDocumentDrafts, readDocuments, TooMuchText, type DocumentDrafts, type DocumentStep, type WrittenDocument } from '@nexgile/agent-ontology/from-documents'
import { costOf } from '@nexgile/agent-ontology/from-sql'
import { count, number, openProgress, readMap, saySteps, sayReport, WrongCall, writeWhole } from './draft-map-file.ts'
import { BOTH_NEEDED, openModel, sayCost } from './draft-map-model.ts'
import type { Output } from './main.ts'

export const DOCUMENT_USAGE = `Or, for written procedures: draft-map --document <file>... [--models <file> --area <id> --out <file>]
  --document <file>      The text of a procedure, .txt or .md, UTF-8. A form feed starts a new page. Can stand several times
  --models <file>        The file with "models:" as in docs/agents/models.md. Without it, the documents are only looked at
  --area <id>            The area in that file whose model "main" reads the documents
  --yes                  Start, although a model costs money`

const BY = { kind: 'program', name: 'draft-map' } as const
/** So many rules and points are shown. All of them are in the map. */
const SHOWN = 20
/** More than 5,000 pages of text. A bigger file is something else. */
const LARGEST_BYTES = 20_000_000
const STEPS: Record<DocumentStep, string> = { read: 'Reading the documents', compare: 'Comparing the rules' }

export async function draftMapFromDocuments(args: string[], output: Output, env: Record<string, string | undefined>, signal?: AbortSignal): Promise<number> {
  try {
    return await run(readOptions(args), output, env, signal)
  } catch (error) {
    if (error instanceof TooMuchText) throw new WrongCall(error.message)
    throw error
  }
}

async function run(options: Options, output: Output, env: Record<string, string | undefined>, signal?: AbortSignal): Promise<number> {
  const documents = options.documents.map(readText)
  const { out } = options
  show(documents, output)
  if (options.models === undefined) { output.out('A model has to read them: say --models, --area and --out.'); return 0 }
  if (out === undefined) throw new WrongCall('Say where to write the map: --out <file>')
  const before = readMap(out)
  const model = await openModel(options.models, options.area!, env, signal)
  const estimate = estimateDocuments(documents, model.price)
  if (estimate.modelQuestions === 0) { output.out('There is no sentence in them, so nothing is asked and nothing is written.'); return 0 }
  output.out(sayCost(model.name, estimate))
  if (!options.yes) { output.out('Nothing was sent. Add --yes to start.'); return 0 }

  const reading = openProgress(`${out}.reading`, { documents: documents.map(({ name }) => name), model: model.name }, emptyDocumentProgress(), output)
  const readAt = new Date().toISOString()
  let drafts: DocumentDrafts
  try {
    drafts = await draftFromDocuments({ documents, model: model.model, readAt, progress: reading.progress, save: reading.save, report: saySteps(STEPS, output), ...(signal ? { signal } : {}) })
  } catch (error) {
    reading.write()
    output.err(`What was read so far is in ${reading.path}. The same command goes on from there.`)
    throw error
  }
  const placed = await placeDocumentDrafts(before, drafts, BY, readAt)
  writeWhole(out, `${JSON.stringify(placed.map, null, 2)}\n`)
  reading.remove()

  sayRules(drafts, output)
  output.out(`Rules: ${sayReport(placed.rules)}`)
  if (placed.objects.added.length + placed.objects.updated.length + placed.objects.unchanged.length > 0) output.out(`Objects: ${sayReport(placed.objects)}`)
  sayOpen(drafts, output)
  sayMissing(drafts, output)
  const { input, output: written, questions } = drafts.usage
  const cost = model.price ? costOf(input, written, model.price) : null
  output.out(`The model "${drafts.model?.model ?? model.name}" answered ${count(questions, 'question')} with ${number(input)} tokens in and ${number(written)} out${cost ? `, about ${cost.amount} ${cost.currency}` : ''}.`)
  output.out(`Written: ${out}`)
  return 0
}

/** Each document in one line, and what stands beside its text: nobody should find out later that a change was still open. */
function show(documents: readonly WrittenDocument[], output: Output): void {
  for (const { name, text, pages, blocks, changes, struck, comments } of readDocuments(documents)) {
    const beside = [[changes.length, 'open change'], [struck.length, 'struck place'], [comments.length, 'comment']].filter(([many]) => (many as number) > 0).map(([many, what]) => count(many as number, what as string))
    output.out(`${name}: ${pages ? count(pages.length, 'page') : `about ${count(Math.max(1, Math.round(text.length / 1_800)), 'page')}`}, ${count(blocks.length, 'paragraph')}${beside.length > 0 ? `, with ${beside.join(', ')}` : ''}`)
  }
}

/** The sentence and the rule, side by side, so that a person sees at once whether they say the same. */
function sayRules({ rules }: DocumentDrafts, output: Output): void {
  const byPerson = rules.filter(({ form }) => form.decided_by !== undefined).length
  output.out(`Found: ${count(rules.length, 'rule')}. ${number(rules.length - byPerson)} can be computed, and ${number(byPerson)} are decided by a person.`)
  for (const { find, sentences, says } of rules.slice(0, SHOWN)) {
    const [source] = [find.content.source ?? []].flat()
    output.out(`- ${find.content.title} (${source && 'ref' in source ? `${source.ref}, ` : ''}${source && 'place' in source ? source.place : ''})`)
    for (const sentence of sentences) output.out(`    “${sentence}”`)
    for (const line of says) output.out(`    = ${line}`)
  }
  if (rules.length > SHOWN) output.out(`- and ${number(rules.length - SHOWN)} more. All of them are in the map.`)
}

function sayOpen({ finds }: DocumentDrafts, output: Output): void {
  const open = finds.flatMap(({ content, open: points }) => (points ?? []).map((point) => ({ ...point, id: content.id })))
  const of = (risk: OpenPoint['risk']) => open.filter((point) => point.risk === risk)
  output.out(`${count(open.length, 'open point')} for a person, the highest risk first:`)
  for (const { risk, id, text } of [...of('high'), ...of('middle'), ...of('low')].slice(0, SHOWN)) output.out(`- [${risk}] ${id}: ${text}`)
  if (open.length > SHOWN) output.out(`- and ${number(open.length - SHOWN)} more. Each stands beside its entry in the map, as "open".`)
}

/** What a reader of the map would not see in it. */
function sayMissing({ versions, without, unread, notCompared, leftOut, thrown }: DocumentDrafts, output: Output): void {
  for (const { documents: [left, right], same } of versions) output.out(`"${left}" and "${right}" are two versions of one text: ${same}% of their paragraphs are the same. If only one of them holds, take the drafts of the other one out.`)
  if (without.length > 0) output.out(`No rule was found in: ${without.join(', ')}.`)
  if (unread.length > 0) output.out(`Not read, because the model gave no answer that can be used: ${unread.map(({ document, place }) => `${document}, ${place}`).join('; ')}. Read these places yourself.`)
  if (notCompared > 0) output.out(`${count(notCompared, 'comparison')} of the rules got no answer, so a contradiction can be missing.`)
  const names = { open_change: 'an open change', struck_text: 'struck words', comment: 'a comment' }
  for (const { document, place, what, text } of leftOut.slice(0, SHOWN)) output.out(`Beside the rules, ${document}, ${place}: ${names[what]}: ${text}`)
  if (leftOut.length > SHOWN) output.out(`And ${number(leftOut.length - SHOWN)} more of these.`)
  if (thrown.notInDocument + thrown.quotes + thrown.misread + thrown.unusable > 0) output.out(`Thrown away: ${count(thrown.notInDocument, 'draft')} with a sentence that is not in the document, ${count(thrown.quotes, 'more sentence')} of this kind, ${number(thrown.unusable)} in a form that cannot be used. Not computed, because it did not fit its sentence: ${number(thrown.misread)}.`)
}

interface Options {
  documents: string[]
  models?: string
  area?: string
  out?: string
  yes: boolean
}

function readOptions(args: string[]): Options {
  let values
  try {
    values = parseArgs({ args, options: { document: { type: 'string', multiple: true }, models: { type: 'string' }, area: { type: 'string' }, out: { type: 'string' }, yes: { type: 'boolean' } } }).values
  } catch {
    throw new WrongCall(DOCUMENT_USAGE)
  }
  const { document: documents = [], models, area, out } = values
  if (documents.length === 0 || documents.some((one) => one.trim() === '')) throw new WrongCall(DOCUMENT_USAGE)
  if (documents.some((one) => /^[a-z][a-z0-9+.-]*:\/\//i.test(one))) throw new WrongCall('Nothing is loaded from the network here. Save the text as a file, and write its path after --document.')
  if ((models === undefined) !== (area === undefined)) throw new WrongCall(BOTH_NEEDED)
  return { documents: [...new Set(documents)], ...(models === undefined ? {} : { models, area: area! }), ...(out === undefined ? {} : { out }), yes: values.yes === true }
}

/** Only text. A PDF or a Word file has to be converted before, and reading its bytes as text would give drafts of nonsense. */
function readText(path: string): WrittenDocument {
  let bytes: Buffer
  try {
    if (statSync(path).size > LARGEST_BYTES) throw new WrongCall(`${path} is larger than ${number(LARGEST_BYTES / 1_000_000)} MB. That is no procedure. Give the text of the documents that hold rules.`)
    bytes = readFileSync(path)
  } catch (error) {
    if (error instanceof WrongCall) throw error
    throw new WrongCall(`${path} cannot be read (${(error as { code?: string }).code ?? 'unknown'}).`)
  }
  const starts = bytes.subarray(0, 5).toString('latin1')
  if (starts === '%PDF-' || starts.startsWith('PK\u0003\u0004') || starts.startsWith('\u00D0\u00CF\u0011\u00E0')) throw new WrongCall(`${path} is ${starts === '%PDF-' ? 'a PDF' : 'a Word file or an archive'}. This command reads text: convert it first, as docs/agents/drafts-from-documents.md describes.`)
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new WrongCall(`${path} is no text in UTF-8. Save it as UTF-8 first.`)
  }
  if (text.includes('\u0000')) throw new WrongCall(`${path} is no text.`)
  return { name: basename(path), text }
}
