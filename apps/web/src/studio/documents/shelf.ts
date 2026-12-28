/**
 * The documents of a project and who searches in them (docs/agents/knowledge.md, "Documents of a package"), without React: what the page
 * shows, and the commands for each press. An agent finds something only with a connection to the documents, a read that searches there, and a
 * policy that allows it, so the page makes what is missing of them.
 */
import type { TFunction } from 'i18next'
import { idFrom, rightOf, type Command } from '@nexgile/agent-spec/edit'
import { divide } from '@nexgile/agent-spec/documents'
import type { PackageFiles, PackageModel } from '@nexgile/agent-spec/files'
import { filePath, PACKAGE_LIMITS, SEARCH_WAYS, type Agent, type Json, type PackageDocument, type Read, type SearchWay } from '@nexgile/agent-spec/schema'
import { ownerOf } from '../edit/new-things'

type Fields = { [name: string]: Json }

/** By title, as people sort. */
export const documentsOf = ({ documents }: PackageModel): PackageDocument[] => Object.values(documents).sort((one, other) => one.title.localeCompare(other.title, undefined, { numeric: true }) || (one.id < other.id ? -1 : 1))

const isOwn = (model: PackageModel, connection: string): boolean => {
  const all = model.connections?.connections ?? {}
  return Object.hasOwn(all, connection) && all[connection]!.kind === 'documents'
}
/** What an agent can ask the documents for: parts that fit a question, or the facts out of them. */
export type Asking = 'search' | 'facts'
/** The reads that ask the documents of this package for it. */
export const readsOf = (model: PackageModel, asking: Asking): Read[] => Object.values(model.reads).filter((read) => isOwn(model, read.connection) && asking in read.call)

const refOf = (read: string) => `read:${read}`
export const toolsOf = (agent: Agent): readonly string[] => agent.tools ?? []

export interface Asker {
  agent: Agent
  /** `not_allowed`: it has the read, and no policy allows it. */
  asks: 'yes' | 'no' | 'not_allowed'
}
export function askersOf(files: PackageFiles, model: PackageModel, asking: Asking): Asker[] {
  const reads = readsOf(model, asking).map(({ id }) => id)
  return Object.values(model.agents).sort((one, other) => one.title.localeCompare(other.title) || (one.id < other.id ? -1 : 1)).map((agent) => {
    const own = reads.filter((id) => toolsOf(agent).includes(refOf(id)))
    if (own.length === 0) return { agent, asks: 'no' }
    return { agent, asks: own.some((id) => rightOf(files, { part: 'agents', id: agent.id }, id) !== 'nobody') ? 'yes' : 'not_allowed' }
  })
}

const PART = {
  type: 'object',
  properties: { title: { type: 'string' }, address: { type: 'string' }, version: { type: 'string' }, changed_at: { type: 'string', nullable: true }, place: { type: 'string' }, text: { type: 'string' } },
  required: ['title', 'address', 'version', 'place', 'text'],
}
/** So many parts an agent gets for one question. A search gives the best ones first. */
export const PARTS = 5

const FACT = {
  type: 'object',
  properties: {
    ...Object.fromEntries(['from', 'from_id', 'from_kind', 'relation', 'to', 'to_id', 'to_kind', 'words', 'title', 'address', 'version', 'place'].map((name): [string, Json] => [name, { type: 'string' }])),
    from_about: { type: 'string', nullable: true }, to_about: { type: 'string', nullable: true }, changed_at: { type: 'string', nullable: true }, contradicts: { type: 'boolean' }, step: { type: 'integer' },
  },
  required: ['from', 'from_id', 'relation', 'to', 'to_id', 'words', 'title', 'contradicts'],
}
/** So many facts an agent gets at most, the nearest first. */
const FACTS = 50

/** The read as the page makes it. Its title and its description are what a model decides by. */
function readFor(t: TFunction, asking: Asking): { id: string; value: Fields } {
  if (asking === 'search') {
    return {
      id: 'search-documents',
      value: {
        title: t('studio.documents.made.read'), description: t('studio.documents.made.about'), call: { search: '${input.question}', limit: PARTS }, use: 'explain',
        input: { type: 'object', properties: { question: { type: 'string', description: t('studio.documents.made.question') } }, required: ['question'] },
        output: { type: 'array', maxItems: PARTS, items: PART },
      },
    }
  }
  return {
    id: 'look-up-facts',
    value: {
      title: t('studio.facts.made.read'), description: t('studio.facts.made.about'), call: { facts: '${input.thing}', to: '${input.other}', steps: PACKAGE_LIMITS.factSteps, limit: FACTS },
      input: { type: 'object', properties: { thing: { type: 'string', description: t('studio.facts.made.thing') }, other: { type: 'string', description: t('studio.facts.made.other') } }, required: ['thing'] },
      output: { type: 'array', maxItems: FACTS, items: FACT },
    },
  }
}

/** The connection and the read, when the package has none. `day`: as the year, the month and the day. */
export function readCommands(t: TFunction, files: PackageFiles, model: PackageModel, asking: Asking, day: string): { commands: Command[]; read: string } {
  const [known] = readsOf(model, asking).filter(({ use }) => use !== 'decide')
  if (known) return { commands: [], read: known.id }
  const connections = model.connections?.connections ?? {}
  const commands: Command[] = []
  let connection = Object.keys(connections).find((name) => isOwn(model, name))
  if (connection === undefined) {
    connection = idFrom('documents', 'documents', new Set(Object.keys(connections)))
    commands.push({ do: 'addThing', part: 'connections', id: connection, value: { kind: 'documents', title: t('studio.documents.made.connection'), access: 'itself' } })
  }
  const { id, value: made } = readFor(t, asking)
  const read = idFrom(id, id, new Set(Object.keys(model.reads)))
  const owner = ownerOf(files)
  const { title, description, ...call } = made
  const value: Fields = {
    title: title!, description: description!, connection, ...call,
    state: 'draft', source: { kind: 'document', ref: 'documents/' }, ...(owner !== undefined && { owner }), valid: { from: day, until: null },
  }
  commands.push({ do: 'addThing', part: 'reads', id: read, value })
  return { commands, read }
}

/** One agent more that asks. */
export function letAsk(t: TFunction, files: PackageFiles, model: PackageModel, asking: Asking, agent: Agent, day: string): Command[] {
  const has = readsOf(model, asking).find(({ id }) => toolsOf(agent).includes(refOf(id)))
  const { commands, read } = has ? { commands: [], read: has.id } : readCommands(t, files, model, asking, day)
  if (!has) commands.push({ do: 'setField', file: filePath('agents', agent.id), path: ['tools'], value: [...toolsOf(agent), refOf(read)] })
  commands.push({ do: 'allow', who: { part: 'agents', id: agent.id }, id: read })
  return commands
}

/** The policy stays: it allows only what an agent has. */
export function stopAsking(model: PackageModel, asking: Asking, agent: Agent): Command[] {
  const reads = new Set(readsOf(model, asking).map(({ id }) => refOf(id)))
  return [{ do: 'setField', file: filePath('agents', agent.id), path: ['tools'], value: toolsOf(agent).filter((tool) => !reads.has(tool)) }]
}

// --- How a question is compared (docs/agents/search.md) ---

/** The searches whose way the page can choose. One for a decision takes only approved pages, and a package has none of these. */
const searchesOf = (model: PackageModel): Read[] => readsOf(model, 'search').filter(({ use }) => use !== 'decide')
const wayOf = ({ call }: Read): SearchWay => ('search' in call && call.by) || 'words'

/** `mixed`: the project has several searches, and they do it in different ways. Null: there is no search yet. */
export function comparedBy(model: PackageModel): SearchWay | 'mixed' | null {
  const ways = new Set(searchesOf(model).map(wayOf))
  return ways.size === 0 ? null : ways.size > 1 ? 'mixed' : [...ways][0]!
}

/** Sets it for all searches of the project. What the page has written itself for the model changes with it, and the words of a person stay. */
export function compareBy(t: TFunction, model: PackageModel, way: SearchWay): Command[] {
  const made: Record<SearchWay, string> = { words: t('studio.documents.made.about'), meaning: t('studio.documents.made.aboutMeaning'), both: t('studio.documents.made.aboutMeaning') }
  return searchesOf(model).filter((read) => wayOf(read) !== way).flatMap((read): Command[] => {
    const file = filePath('reads', read.id)
    return [
      // without the field it is the words: then the package is as one from before
      { do: 'setField', file, path: ['call', 'by'], ...(way !== 'words' && { value: way }) },
      ...(read.description !== undefined && read.description !== made[way] && SEARCH_WAYS.some((one) => made[one] === read.description) ? [{ do: 'setField' as const, file, path: ['description'], value: made[way] }] : []),
    ]
  })
}

// --- New documents --------------------------------------------------------------------------------------------------------------------------

export interface NewDocument {
  title: string
  /** The name of the file. */
  source: string
  text: string
  /** Take the place of the documents that came from a file with this name. */
  replaces: boolean
}

const cut = (text: string, most: number): string => [...text].slice(0, most).join('').trim()
const onOneLine = (text: string): string => text.replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, ' ').trim()

/** Those that came from a file with this name, in the order of their parts. */
export const cameFrom = (model: PackageModel, source: string): PackageDocument[] =>
  documentsOf(model).filter((one) => one.source === onOneLine(source))

/** As a file of the package keeps it: one kind of line end, and no empty lines before the first words. */
const asInFile = (text: string): string => text.replaceAll(/\r\n?/g, '\n').replace(/^(?:[^\S\n]*\n)+/, '')

export interface Added {
  commands: Command[]
  /** How many documents there are more than before, and how many got another text. */
  added: number
  replaced: number
  /** Their ids, in the order of the files. */
  ids: string[]
}

/** The commands for some files that were read. A text that is too long for one document becomes several. */
export function addCommands(t: TFunction, model: PackageModel, news: readonly NewDocument[]): Added {
  const taken = new Set(Object.keys(model.documents))
  const result: Added = { commands: [], added: 0, replaced: 0, ids: [] }
  for (const { title, source: name, text, replaces } of news) {
    const source = cut(onOneLine(name), PACKAGE_LIMITS.value)
    const whole = onOneLine(title) || source
    const old = replaces ? cameFrom(model, source) : []
    const texts = divide(asInFile(text)).map(asInFile)
    for (const [index, body] of texts.entries()) {
      const said = texts.length === 1 ? cut(whole, PACKAGE_LIMITS.title) : t('studio.documents.partOf', { title: cut(whole, PACKAGE_LIMITS.title - 20), part: index + 1, of: texts.length })
      const before = old[index]
      if (before) {
        const file = filePath('documents', before.id)
        result.commands.push({ do: 'setField', file, path: ['body'], value: body }, { do: 'setField', file, path: ['title'], value: said })
        // the day was that of the old text
        if (before.date !== undefined) result.commands.push({ do: 'setField', file, path: ['date'] })
        result.replaced++
        result.ids.push(before.id)
        continue
      }
      const id = idFrom(texts.length === 1 ? whole : `${cut(whole, 34)} ${index + 1}`, 'document', taken)
      taken.add(id)
      result.commands.push({ do: 'addThing', part: 'documents', id, value: { title: said, source, body } })
      result.added++
      result.ids.push(id)
    }
    for (const { id } of old.slice(texts.length)) result.commands.push({ do: 'removeThing', part: 'documents', id })
  }
  return result
}
