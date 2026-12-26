/** Written procedures as a source of `map draft`: a model reads them, and code checks every sentence and every number that it gives. */
import { existsSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import {
  draftFromDocuments, emptyDocumentProgress, estimateDocuments, placeDocumentDrafts, readDocuments, TooMuchText,
  type DocumentDrafts, type DocumentOptions, type DocumentProgress, type DocumentStep, type WrittenDocument,
} from '@nexgile/agent-ontology/from-documents'
import type { DraftModel } from '@nexgile/agent-ontology/from-sql'
import type { Said } from '../map/state.ts'
import type { Call, Surroundings } from './command.ts'
import { CommandError, EXIT, wrongUse } from './exit.ts'
import { BY, FROM_WHEN, nameOf, saySteps, SHOWN, WHO_OWNS, type Drafted, type Source } from './map-source.ts'
import { openModel, type OpenedModel } from './model.ts'
import { readNamed } from './named-file.ts'
import { count } from './text.ts'
import { writeWhole } from './whole-file.ts'

/** More than 5,000 pages of text. A bigger file is something else. */
const LARGEST_BYTES = 20_000_000
const STEPS: Record<DocumentStep, string> = { read: 'Reading the documents', compare: 'Comparing the rules' }
const WRITE_EVERY_MS = 5_000

/** Only text. A PDF or a Word file has to be converted before, and reading its bytes as text would give drafts of nonsense. */
function readText(word: string, around: Surroundings): WrittenDocument {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(word)) throw wrongUse('Nothing is loaded from the network here. Save the document as a text file, and give its path.')
  const { bytes, name } = readNamed(word, around, 'the text of a procedure', LARGEST_BYTES)
  const starts = Buffer.from(bytes.subarray(0, 4)).toString('latin1')
  const kind = starts === '%PDF' ? 'a PDF' : starts === 'PK\u0003\u0004' || starts === '\u00D0\u00CF\u0011\u00E0' ? 'a Word file or an archive' : null
  if (kind) throw new CommandError(EXIT.problem, 'no_text', `${name} is ${kind}, and this command reads text. Convert it first: docs/agents/drafts-from-documents.md says how.`)
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new CommandError(EXIT.problem, 'no_text', `${name} is no text in UTF-8. Save it as UTF-8 first.`)
  }
  if (text.includes('\u0000')) throw new CommandError(EXIT.problem, 'no_text', `${name} is no text.`)
  return { name: basename(name), text }
}

const ASKED = new Error('a question without a kept answer')
/** With this model, only kept answers count: whoever has them all sends nothing, so nobody has to be asked. */
const NOBODY: DraftModel = { ask: () => Promise.reject(ASKED) }

export function fromDocuments(words: readonly string[], call: Call, around: Surroundings): Source {
  const { options, lists, switches } = call
  if (lists.choose !== undefined) throw wrongUse('--choose is for a service or a database. Of a document, everything is read.')
  if (options.name !== undefined && words.length > 1) throw wrongUse('--name is for one document. Several are called as their files are.')
  const documents = [...new Set(words)].map((word) => readText(word, around))
  if (options.name !== undefined) documents[0]!.name = nameOf(options.name)
  return {
    name: documents.map(({ name }) => name).sort().join(', '),
    async draft(folder, said, _choose, readAt) {
      const opened = openModel(call, around)
      const list = documents.map(look)
      if (!opened) return { list, next: `${count(list.length, 'document')}. Nothing was sent and nothing was written. A model has to read them: say which with --model, --model-service and --model-key.` }
      try {
        const { modelQuestions, inputTokens, outputTokens } = estimateDocuments(documents, null)
        if (modelQuestions === 0) return { list, next: 'There is no sentence in them. Nothing was sent and nothing was written.' }
        const cost = `The model "${opened.name}" would get ${count(modelQuestions, 'question')}, with about ${inputTokens.toLocaleString('en-US')} tokens in and ${outputTokens.toLocaleString('en-US')} out. Its service has a price for them.`
        const answers = answersIn(join(folder.folder, '.nexgile', 'documents.json'), folder.show('.nexgile/documents.json'), opened)
        const readWith = (model: DraftModel, more: Partial<DocumentOptions> = {}) => draftFromDocuments({ documents, model, readAt, progress: answers.progress, ...more })
        const hasAll = await readWith(NOBODY).then(() => true, (err) => { if (err === ASKED) return false; throw err })
        if (!hasAll && !switches.has('yes')) {
          if (!around.ask) throw wrongUse(`${cost} Nothing was sent. To send the words of the documents to ${opened.at}, add --yes.`)
          const answer = await around.ask(`Send the words of ${documents.length === 1 ? 'this document' : 'these documents'} to ${opened.at}? Type yes: `, [...list.map(({ place, says }) => `${place}  ${says}`), cost])
          if (answer.trim().toLowerCase() !== 'yes') return { list: [], next: 'Nothing was sent and nothing was written.' }
        }
        let drafts: DocumentDrafts
        try {
          drafts = await readWith(opened.model, { save: answers.save, report: saySteps(STEPS, around, { everyMs: 10_000, eachStep: true }) })
        } catch (err) {
          await answers.write()
          if (err instanceof CommandError) throw new CommandError(err.exit, err.code, `${err.message.replace(/[^.!?…]$/, '$&.')} No entry was written.${Object.keys(answers.progress.answers).length > 0 ? ` What was answered so far is in ${answers.name}: the same command goes on from there.` : ''}`)
          throw err
        }
        await answers.write()
        withWhatWasSaid(drafts, said)
        const placed = await placeDocumentDrafts(folder.disk.map, drafts, BY, readAt)
        return { disk: { ...folder.disk, map: placed.map }, reports: [placed.objects, placed.rules], ...told(drafts, said, documents.length === 1 ? 'this document' : 'these documents') }
      } catch (err) {
        if (err instanceof TooMuchText) throw new CommandError(EXIT.problem, 'too_many', err.message)
        throw err
      }
    },
  }
}

/** One document in one line, with what stands beside its text: nobody should find out later that a change was still open. */
function look(document: WrittenDocument): { place: string; says: string } {
  const [{ name, text, pages, blocks, changes, struck, comments }] = readDocuments([document]) as [ReturnType<typeof readDocuments>[number]]
  const beside = ([[changes.length, 'open change'], [struck.length, 'struck place'], [comments.length, 'comment']] as const).filter(([n]) => n > 0).map(([n, what]) => count(n, what))
  return { place: name, says: `${pages ? count(pages.length, 'page') : `about ${count(Math.max(1, Math.round(text.length / 1_800)), 'page')}`}, ${count(blocks.length, 'paragraph')}${beside.length > 0 ? `, with ${beside.join(', ')}` : ''}` }
}

/** The days in the text win: only a rule without any gets those of the person, and is not asked about them again. */
function withWhatWasSaid({ finds }: DocumentDrafts, { owner, valid }: Said): void {
  for (const find of finds) {
    find.content = { ...find.content, ...(owner === undefined || find.content.owner !== undefined ? {} : { owner }), ...(valid === undefined || find.content.valid !== undefined ? {} : { valid }) }
    if (valid !== undefined) find.open = find.open?.filter(({ code }) => code !== 'from_when')
  }
}

/**
 * Every answer of the model, by the digest of its question. After a break nothing is paid for twice, and the same documents give the same
 * drafts the second time, without asking. It holds words of the documents, so only its owner may read it, and Git never sees it.
 */
function answersIn(path: string, name: string, { name: model, at }: OpenedModel): { name: string; progress: DocumentProgress; save(): Promise<void>; write(): Promise<void> } {
  const progress = emptyDocumentProgress()
  if (existsSync(path)) {
    try {
      const file = JSON.parse(readFileSync(path, 'utf8')) as { version?: unknown; model?: unknown; at?: unknown; answers?: DocumentProgress['answers'] }
      // a question without an answer that could be read is asked again
      if (file.version === progress.version && file.model === model && file.at === at) progress.answers = Object.fromEntries(Object.entries(file.answers ?? {}).filter(([, answer]) => typeof answer?.text === 'string'))
    } catch {
      // somebody else has written this file: everything is asked again
    }
  }
  const known = Object.keys(progress.answers).length
  let writing: Promise<void> | null = null
  let written = 0
  const write = async (): Promise<void> => {
    await writing
    if (Object.keys(progress.answers).length > known) await writeWhole([{ path, bytes: new TextEncoder().encode(JSON.stringify({ version: progress.version, model, at, answers: progress.answers })), secret: true }], 'replace', () => name)
  }
  return {
    name, progress, write,
    // questions are asked side by side, so an answer that comes while the file is written waits for the next time
    save: async () => {
      if (writing || Date.now() - written < WRITE_EVERY_MS) return
      writing = write().finally(() => {
        writing = null
        written = Date.now()
      })
      await writing
    },
  }
}

const BESIDE = { open_change: 'an open change', struck_text: 'struck words', comment: 'a comment' }

/** What a reader of the files would not see in them, and each sentence beside its rule. */
function told({ rules, versions, without, unread, notCompared, leftOut, thrown, usage, model }: DocumentDrafts, { owner, valid }: Said, whom: string): Pick<Drafted, 'found' | 'leftOut' | 'questions' | 'notes' | 'json'> {
  const byPerson = rules.filter(({ form }) => form.decided_by !== undefined).length
  return {
    found: [
      `${count(rules.length, 'rule')}: ${rules.length - byPerson} can be computed, and ${byPerson} ${byPerson === 1 ? 'is' : 'are'} decided by a person.`,
      ...rules.slice(0, SHOWN).flatMap(({ find: { content }, sentences, says }) => {
        const [source] = [content.source ?? []].flat()
        const { ref, place } = (source ?? {}) as { ref?: string; place?: string }
        return [`- ${content.title} (${[ref, place].filter(Boolean).join(', ')})`, ...sentences.map((sentence) => `    “${sentence}”`), ...says.map((line) => `    = ${line}`)]
      }),
      ...(rules.length > SHOWN ? [`- and ${rules.length - SHOWN} more. All of them are in the files.`] : []),
    ],
    leftOut: [
      ...unread.map(({ document, place }) => ({ place: `${document}, ${place}`, title: document, code: 'not_read', text: 'the model gave no answer that can be used. Read this place yourself.' })),
      ...leftOut.map(({ document, place, what, text }) => ({ place: `${document}, ${place}`, title: document, code: what, text: `${BESIDE[what]}: ${text}` })),
    ],
    questions: [
      ...versions.map(({ documents: [left, right], same }) => `"${left}" and "${right}" are two versions of one text: ${same}% of their paragraphs are the same. If only one of them holds, delete the drafts of the other one.`),
      ...(owner === undefined ? [WHO_OWNS(whom)] : []),
      ...(valid === undefined && rules.some(({ find }) => find.content.valid === undefined) ? [FROM_WHEN] : []),
    ],
    notes: [
      ...(without.length > 0 ? [`No rule was found in: ${without.join(', ')}.`] : []),
      ...(notCompared > 0 ? [`${count(notCompared, 'comparison')} of the rules got no answer, so a contradiction can be missing.`] : []),
      ...(thrown.notInDocument + thrown.quotes + thrown.unusable > 0 ? [`Thrown away: ${count(thrown.notInDocument, 'draft')} with a sentence that is not in the document, ${count(thrown.quotes, 'more sentence')} of this kind, and ${thrown.unusable} in a form that cannot be used.`] : []),
      ...(thrown.misread > 0 ? [`Not computed, because the model read a sentence differently than it stands there: ${thrown.misread}. A person decides these.`] : []),
      ...(usage.questions > 0 ? [`The model "${model?.model}" answered ${count(usage.questions, 'question')} with ${usage.input.toLocaleString('en-US')} tokens in and ${usage.output.toLocaleString('en-US')} out.`] : ['Everything was answered before, so no model was asked.']),
    ],
    json: { rules: rules.map(({ find, sentences, says }) => ({ id: find.content.id, sentences, says })), versions, without, not_compared: notCompared, thrown_away: thrown, usage },
  }
}
