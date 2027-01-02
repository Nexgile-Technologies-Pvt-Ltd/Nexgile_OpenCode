/**
 * SRC-6 (#908): every way to a knowledge file, asked by who may read it at its source and by who may not, against
 * PostgreSQL. Two tables name every route of `specs-knowledge.ts`, `knowledge-connections.ts`, `knowledge-shared.ts` and `knowledge-labels.ts`, and every tool of the
 * MCP server. A route or tool that is new and has no entry fails the first tests: say there what it shows.
 *
 * - **about**: it names one file (or a folder, a link). Who may not read it gets the answer of an id that never was, word
 *   for word, and what they sent changed nothing. The reader gets the entry's own answer.
 * - **shows**: it answers a list, a search or a count. Who may not read the files gets, word for word, what they get when
 *   the files are not there: no name, no number and no "20 more" tells of one. The reader's answer names it.
 * - **quiet**: it answers about a source or a connection. No answer names a file, whoever asks; who manages connections is
 *   told how many there are.
 * - **taken**: it makes something with a name. The name of a file that somebody may not read is taken, and that is all it says.
 * - **none**: it shows no knowledge file; the entry says why. A tool that takes or answers the id of a file cannot say so.
 *
 * A third table has what rests on a file elsewhere (a requirement's source, a work item, an open point, a chat, a stored
 * object, an export): it is there for everyone, and neither the file's name nor its words are, but for the reader.
 *
 * SRC-6.3 (#909): every entry is asked twice more by the reader, an hour after the source was asked who may read the files:
 * once when they have lost the right there, and once when the source does not answer. No words of a file come then.
 *
 * The readers are matched by address (../readers/store.ts). Those who may not: the organisation's Owner, who owns the
 * project too, an Admin, a viewer, somebody of another organisation, and a script with a service token of the Admin role.
 * SRC-15 (#918): the reader's tools are asked once more with a confidentiality label on the files, one time for each rule and
 * for the AI connection the answer is made on. A model gets what it would get if the files were not there; people get all of it.
 * SRC-8 (#911): at the end the same files are of a source that is shared with another project alone, and everyone may read
 * them at their source. Then the tables are asked once more by who has no role there.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { KNOWLEDGE_CONNECTION_ROUTES, KNOWLEDGE_LABEL_ROUTES, KNOWLEDGE_PRIVATE_ROUTES, KNOWLEDGE_TREE_ROUTES, KNOWLEDGE_REMOVAL_ROUTES, KNOWLEDGE_SHARED_ROUTES, SPECS_KNOWLEDGE_ROUTES } from '@nexgile/platform-client'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { z } from 'zod'
import { BASE, type Person, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { FLAGS } from '../../flags/registry.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { insertToken } from '../../modules/api-tokens/store.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../../modules/oauth/internal-agent.ts'
import { recordSkillReads, ruleSkillsOf } from '../../specs/agent-chat/skill-rules.ts'
import { startCollab, type CollabService } from '../../specs/collab/index.ts'
import { objectsPart, type ExportPartContext } from '../../privacy/export-job.ts'
import { tablesPart } from '../../privacy/export-tables.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember } from '../../specs/store.ts'
import { insertConnection } from '../connections/store.ts'
import { ConnectorError } from '../connectors/connector.ts'
import { processExtractor } from '../extractor.ts'
import { conversionPlaces, createIngestHandler } from '../ingest.ts'
import { useOwnersSwitch } from '../owners/switch.ts'
import { usePersonalDataSwitch } from '../personal-data/policy.ts'
import { INGEST_JOB } from '../queue.ts'
import { noteChecked, readerList, setFileAccess, storePrincipals } from '../readers/store.ts'
import { wordPicture, wordRelationships } from '@nexgile/file-readers/testing/drawing-file'
import { MemoryConnector } from './memory-connector.ts'
import { A, connected, depsWith, openSyncWorld, P, project, w } from './sync-world.ts'
import { heading, p, run, wordFile } from '@nexgile/file-readers/testing/word-file'

setDefaultTimeout(120_000)

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const PNG = new Uint8Array(readFileSync(join(import.meta.dir, '../../../../../packages/file-readers/src/__tests__/fixtures', 'checkout-screen.png')))

/** What only the restricted files have: in a word of their text, their names, their folder, and where they come from. */
const WORD = 'quokkaberry'
const SIGNS = [WORD, 'Falkensee', 'ext-secret', 'secret.docs.test']

const SAID = `The ${WORD} plan moves the depot in June.`
/** What both the restricted file and the open one say, so that they are near-copies. */
const SHARED = Array.from({ length: 12 }, (_, i) => `Paragraph ${i + 1}: the depot takes parcels of kind ${i + 1} until ${i + 6} in the evening, and the keeper writes each one down.`)

/** The things a request can be about: files, a folder and a link that only the reader is told of. */
type Secret = 'plan' | 'text' | 'spare' | 'held' | 'policy' | 'folder' | 'link'
interface Target {
  id: string
  externalId: string
}
const secret = {} as Record<Secret, Target>
/** An open file of the project, near the restricted one, and one of the organisation. */
const open = { twin: '', orgTwin: '' }
const place = { source: '', orgSource: '', connection: '', item: '', requirements: '', slug: '', picture: '', object: '', chat: '', openPoint: 0, upgrade: '', component: '' }

const org = () => `/api/v1/orgs/${A}`
const inProject = (path: string) => `${org()}/spec-projects/${project}${path}`
const ofFile = (t: Target, path = '') => `${org()}/knowledge/${t.id}${path}`
const ofSource = (path = '') => `${org()}/knowledge-sources/${place.source}${path}`
const ofConnection = (path = '') => `${org()}/knowledge-connections/${place.connection}${path}`

// ── the tables ───────────────────────────────────────────────────────────────

type Call = [method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown]
interface About<A> {
  about: Secret
  ask: (t: Target) => A
  /** What the reader is answered: a status or a tool's error code, and whether the file shows in it. */
  reader: number | string
  names?: boolean
}
interface Shows<A> {
  shows: () => A
}
interface Quiet<A> {
  quiet: () => A
}
interface Taken<A> {
  taken: () => A
  refused: string
}
/** Something made here that rests on the file: whoever may not read it is told of the place, and of nothing in the file. */
interface Rests<A> {
  rests: () => A
}
type Entry<A> = About<A> | Shows<A> | Quiet<A> | Taken<A> | Rests<A> | { none: string }

const upload = (name: string) => ({ files: [{ name, contentType: 'text/markdown', sizeBytes: 5, sha256: sha(new TextEncoder().encode('other')) }] })
/** The same content, which is what the answer names a file for. */
const asked = (name: string, bytes: Uint8Array) => ({ files: [{ name, contentType: 'text/markdown', sizeBytes: bytes.length, sha256: sha(bytes) }] })
const BEFORE_FILES = 'a source has no file before it was started: its numbers are of the documents at the source, for who manages connections'
const COUNTED = 'the numbers of the documents at the source, by type and by reason, for who manages connections'
const MINE = 'the files that the caller added by hand, and none that came from a source'
const NO_FILE = 'a connection has no files: its sources do'

const ofTree = (path = '') => `${org()}/knowledge-places/${project}/tree${path}`

const ROUTES: Record<string, Entry<Call>> = {
  'specs.knowledge.org.list': { shows: () => ['GET', `${org()}/knowledge`] },
  'specs.knowledge.project.list': { shows: () => ['GET', inProject('/knowledge')] },
  'specs.knowledge.org.upload': { taken: () => ['POST', `${org()}/knowledge`, upload('Falkensee policy.md')], refused: 'name_taken' },
  'specs.knowledge.project.upload': { taken: () => ['POST', inProject('/knowledge'), upload('Falkensee notes.md')], refused: 'name_taken' },
  'specs.knowledge.org.added': { none: MINE },
  'specs.knowledge.project.added': { none: MINE },
  'specs.knowledge.org.checkFiles': { none: 'asked by Owners and Admins of the organisation alone, whom the list below has no reader of; it is the function of specs.knowledge.project.checkFiles' },
  'specs.knowledge.project.checkFiles': { shows: () => ['POST', inProject('/knowledge/check'), asked('Falkensee notes.md', markdown('Falkensee notes', SAID))] },
  'specs.knowledge.org.createNote': { taken: () => ['POST', `${org()}/knowledge/notes`, { name: 'Falkensee policy.md', markdown: 'Mine' }], refused: 'name_taken' },
  'specs.knowledge.project.createNote': { taken: () => ['POST', inProject('/knowledge/notes'), { name: 'Falkensee notes.md', markdown: 'Mine' }], refused: 'name_taken' },
  'specs.knowledge.search': { shows: () => ['GET', inProject('/knowledge/search?q=depot&limit=20')] },
  'specs.knowledge.get': { about: 'plan', ask: (t) => ['GET', ofFile(t)], reader: 200, names: true },
  'specs.knowledge.personalData.get': { about: 'held', ask: (t) => ['GET', ofFile(t, '/personal-data')], reader: 200 },
  'specs.knowledge.personalData.examples': { about: 'held', ask: (t) => ['GET', ofFile(t, '/personal-data/examples')], reader: 200 },
  'specs.knowledge.personalData.decide': { about: 'held', ask: (t) => ['POST', ofFile(t, '/personal-data'), { decision: 'discard', version: 1 }], reader: 202 },
  'specs.knowledge.quotes': { about: 'plan', ask: (t) => ['GET', ofFile(t, `/quotes?q=${encodeURIComponent(SAID)}`)], reader: 200, names: true },
  'specs.knowledge.pictures.list': { about: 'plan', ask: (t) => ['GET', ofFile(t, '/pictures')], reader: 200, names: true },
  'specs.knowledge.pictures.describe': { about: 'plan', ask: (t) => ['POST', ofFile(t, '/pictures/describe')], reader: 403 },
  'specs.knowledge.pictures.view': { about: 'plan', ask: (t) => ['GET', ofFile(t, `/pictures/${place.picture}`)], reader: 200 },
  'specs.knowledge.pictures.confirm': { about: 'plan', ask: (t) => ['PUT', ofFile(t, `/pictures/${place.picture}`), { text: 'A form' }], reader: 200 },
  'specs.knowledge.pictures.forget': { about: 'plan', ask: (t) => ['DELETE', ofFile(t, `/pictures/${place.picture}`)], reader: 204 },
  'specs.knowledge.pages.list': { about: 'plan', ask: (t) => ['GET', ofFile(t, '/pages')], reader: 200 },
  'specs.knowledge.pages.get': { about: 'plan', ask: (t) => ['GET', ofFile(t, '/pages/1')], reader: 200, names: true },
  'specs.knowledge.pages.correct': { about: 'plan', ask: (t) => ['PUT', ofFile(t, '/pages/1'), { version: 1, revision: 0, text: 'Read again' }], reader: 200 },
  'specs.knowledge.org.copies.list': { shows: () => ['GET', `${org()}/knowledge-copies`] },
  'specs.knowledge.project.copies.list': { shows: () => ['GET', inProject('/knowledge-copies')] },
  'specs.knowledge.copies.compare': { about: 'plan', ask: (t) => ['GET', `${org()}/knowledge/${open.twin}/copies/${t.id}`], reader: 200, names: true },
  'specs.knowledge.copies.decide': { about: 'plan', ask: (t) => ['POST', `${org()}/knowledge/${open.twin}/copies`, { decision: 'only_this', others: [t.id] }], reader: 204 },
  'specs.knowledge.state.set': { about: 'plan', ask: (t) => ['PUT', `${org()}/knowledge/${open.twin}/state`, { state: 'replaced', replacedBy: t.id }], reader: 200, names: true },
  'specs.knowledge.trust.set': { about: 'plan', ask: (t) => ['PUT', ofFile(t, '/trust'), { level: 'conversation' }], reader: 200, names: true },
  // of a file that has a source, the source says it
  'specs.knowledge.withdrawal.set': { about: 'plan', ask: (t) => ['PUT', ofFile(t, '/withdrawal'), { withdrawn: { reason: 'archived' } }], reader: 409 },
  'specs.knowledge.validity.set': { about: 'plan', ask: (t) => ['PUT', ofFile(t, '/validity'), { validity: { from: null, to: '2099-12-31' } }], reader: 200, names: true },
  'specs.knowledge.owner.set': { about: 'plan', ask: (t) => ['PUT', ofFile(t, '/owner'), { owner: { label: 'Falkensee keepers' } }], reader: 200, names: true },
  'specs.knowledge.update': { about: 'plan', ask: (t) => ['PATCH', ofFile(t), { language: 'en' }], reader: 200, names: true },
  'specs.knowledge.delete': { about: 'spare', ask: (t) => ['DELETE', ofFile(t)], reader: 204 },
  'specs.knowledge.retry': { about: 'plan', ask: (t) => ['POST', ofFile(t, '/retry')], reader: 409 },
  'specs.knowledge.unlock': { about: 'plan', ask: (t) => ['POST', ofFile(t, '/password'), { version: 1, password: 'open sesame' }], reader: 409 },
  'specs.knowledge.download': { about: 'plan', ask: (t) => ['GET', ofFile(t, '/versions/1/download')], reader: 302 },
  'specs.knowledge.versions.compare': { about: 'plan', ask: (t) => ['GET', ofFile(t, '/versions/1/changes')], reader: 200, names: true },
  'specs.knowledge.text': { about: 'plan', ask: (t) => ['GET', ofFile(t, '/text')], reader: 200, names: true },
  'specs.knowledge.preview': { about: 'text', ask: (t) => ['GET', ofFile(t, '/versions/1/preview')], reader: 200, names: true },
  'specs.knowledge.document': { about: 'text', ask: (t) => ['POST', ofFile(t, '/document')], reader: 409 },
  'specs.knowledge.note': { none: 'a note is written here: no source has it, and everyone of its place reads it' },
  'specs.knowledge.org.folders.list': { shows: () => ['GET', `${org()}/knowledge-folders`] },
  'specs.knowledge.org.folders.create': { none: 'names no file: knowledge-readers.integration.ts has the folder that is hidden and made again' },
  'specs.knowledge.project.folders.list': { shows: () => ['GET', inProject('/knowledge-folders')] },
  'specs.knowledge.project.folders.create': { none: 'names no file: knowledge-readers.integration.ts has the folder that is hidden and made again' },
  'specs.knowledge.folders.update': { about: 'folder', ask: (t) => ['PATCH', `${org()}/knowledge-folders/${t.id}`, { name: 'Falkensee folder' }], reader: 200, names: true },
  'specs.knowledge.folders.delete': { about: 'folder', ask: (t) => ['DELETE', `${org()}/knowledge-folders/${t.id}`], reader: 409 },
  'specs.knowledge.tree.level': { shows: () => ['GET', ofTree()] },
  'specs.knowledge.tree.createPage': { about: 'plan', ask: (t) => ['POST', ofTree('/pages'), { name: 'Below it', under: { fileId: t.id } }], reader: 409 },
  'specs.knowledge.tree.write': { about: 'folder', ask: (t) => ['PUT', ofTree(`/folders/${t.id}/page`), {}], reader: 409 },
  'specs.knowledge.tree.move': { about: 'plan', ask: (t) => ['POST', ofTree('/moves'), { item: { fileId: t.id }, under: null }], reader: 409 },
  'specs.knowledge.tree.inside': { about: 'plan', ask: (t) => ['GET', ofTree(`/inside?fileId=${t.id}`)], reader: 200 },
  'specs.knowledge.tree.deleted': { none: 'what a source keeps, as the files here, is never deleted together, and who may not open all of a deletion is not told of it: tree/__tests__/deleting.integration.ts' },
  'specs.knowledge.tree.copy': { about: 'plan', ask: (t) => ['POST', ofTree('/copies'), { item: { fileId: t.id }, under: null }], reader: 409 },
  'specs.knowledge.tree.delete': { about: 'plan', ask: (t) => ['POST', ofTree('/deletions'), { item: { fileId: t.id }, counts: { pages: 0, files: 1, folders: 0 } }], reader: 409 },
  'specs.knowledge.tree.restore': { none: 'names a deletion, which nobody is told of who may not open all of it: tree/__tests__/deleting.integration.ts' },
  'specs.knowledge.tree.purge': { none: 'names a deletion, which nobody is told of who may not open all of it: tree/__tests__/deleting.integration.ts' },
  'specs.knowledge.completeUpload': { about: 'plan', ask: (t) => ['POST', ofFile(t, '/versions/1/complete')], reader: 200 },
  'specs.knowledge.org.sources.list': { shows: () => ['GET', `${org()}/knowledge-sources`] },
  'specs.knowledge.org.sources.create': { none: "a script's source, which has no file yet" },
  'specs.knowledge.project.sources.list': { shows: () => ['GET', inProject('/knowledge-sources')] },
  'specs.knowledge.project.sources.create': { none: "a script's source, which has no file yet" },
  'specs.knowledge.sources.update': { quiet: () => ['PATCH', ofSource(), { name: 'Library' }] },
  'specs.knowledge.sources.delete': { none: "answers nothing: knowledge-readers.integration.ts has what becomes of a source's files" },
  'specs.knowledge.sources.seen': { quiet: () => ['POST', ofSource('/seen'), { externalIds: ['another'] }] },
  'specs.knowledge.sources.sync': { quiet: () => ['POST', ofSource('/sync')] },
  'specs.knowledge.sources.notCopied': { quiet: () => ['GET', ofSource('/not-copied')] },
  'specs.knowledge.sources.retry': { quiet: () => ['POST', ofSource('/retry')] },
  'specs.knowledge.sources.withdrawal': { quiet: () => ['POST', ofSource('/withdrawal'), { id: crypto.randomUUID(), answer: 'keep' }] },
  'specs.knowledge.sources.deleteFile': { about: 'plan', ask: (t) => ['DELETE', ofSource(`/files?externalId=${t.externalId}`)], reader: 409 },
  'specs.knowledge.links.workItem.list': { shows: () => ['GET', `${org()}/work-items/${place.item}/knowledge-links`] },
  'specs.knowledge.links.workItem.create': { about: 'text', ask: (t) => ['POST', `${org()}/work-items/${place.item}/knowledge-links`, { fileId: t.id }], reader: 201, names: true },
  'specs.knowledge.links.document.list': { shows: () => ['GET', `${org()}/documents/${place.requirements}/knowledge-links`] },
  'specs.knowledge.links.document.create': { about: 'text', ask: (t) => ['POST', `${org()}/documents/${place.requirements}/knowledge-links`, { fileId: t.id }], reader: 201, names: true },
  'specs.knowledge.links.delete': { about: 'link', ask: (t) => ['DELETE', `${org()}/knowledge-links/${t.id}`], reader: 204 },

  // DRD-14: the plan has a recording beside it, and nobody who speaks in it, so that there is nobody to name
  'specs.knowledge.speakers.list': { about: 'plan', ask: (t) => ['GET', ofFile(t, '/speakers')], reader: 200 },
  'specs.knowledge.speakers.name': { about: 'plan', ask: (t) => ['PUT', ofFile(t, '/speakers'), { version: 1, names: [{ label: 'Speaker 1', name: 'Mia' }] }], reader: 400 },
  'specs.knowledge.recording.download': { about: 'plan', ask: (t) => ['GET', ofFile(t, '/recording')], reader: 302 },
  'specs.knowledge.recording.delete': { about: 'plan', ask: (t) => ['DELETE', ofFile(t, '/recording')], reader: 204 },

  // KNW-3: the caller's own area. The plan is of a source, which says who reads it, so it is neither kept nor copied
  'specs.knowledge.private.get': { none: 'names no file: the id of the caller\'s own area' },
  'specs.knowledge.private.open': { none: 'names no file: the id of the caller\'s own area' },
  'specs.knowledge.private.publish': { about: 'plan', ask: (t) => ['POST', ofFile(t, '/publish'), { to: { kind: 'knowledge' } }], reader: 409 },
  'specs.knowledge.private.keep': { about: 'plan', ask: (t) => ['POST', ofFile(t, '/keep-private')], reader: 409 },
  'specs.knowledge.private.copy': { about: 'plan', ask: (t) => ['POST', inProject('/private-area/copies'), { fileId: t.id }], reader: 409 },

  // SRC-19: for Owners and Admins, who are not among this file's readers; its reader is an Editor
  'specs.knowledgeRemovals.preview': { about: 'plan', ask: (t) => ['GET', ofFile(t, '/legal-deletion')], reader: 403 },
  'specs.knowledgeRemovals.create': { about: 'plan', ask: (t) => ['POST', ofFile(t, '/legal-deletion')], reader: 403 },
  'specs.knowledgeRemovals.list': { none: 'has no name of a file and nothing that a file said' },
  'specs.knowledgeRemovals.get': { none: 'removal/__tests__/removal.integration.ts has the report about a file that says the same as a removed one' },

  'specs.knowledgeLabels.setOnFile': { about: 'plan', ask: (t) => ['PUT', ofFile(t, '/label'), { labelId: null }], reader: 200, names: true },
  'specs.knowledgeLabels.list': { none: 'the labels and how many files have each, for who decides on them; nobody else is told a number' },
  'specs.knowledgeLabels.create': { none: 'a label that no file has' },
  'specs.knowledgeLabels.update': { none: 'the label, and how many files have it, for who decides on labels' },
  'specs.knowledgeLabels.delete': { none: 'answers nothing' },
  'specs.knowledgeLabels.settings': { none: 'answers what the list answers' },

  'specs.knowledgeConnections.list': { quiet: () => ['GET', `${org()}/knowledge-connections`] },
  'specs.knowledgeConnections.create': { none: NO_FILE },
  'specs.knowledgeConnections.get': { quiet: () => ['GET', ofConnection()] },
  'specs.knowledgeConnections.update': { quiet: () => ['PATCH', ofConnection(), { name: 'Library' }] },
  'specs.knowledgeConnections.delete': { none: "answers nothing: knowledge-readers.integration.ts has what becomes of a source's files" },
  'specs.knowledgeConnections.check': { none: NO_FILE },
  'specs.knowledgeConnections.setCredential': { none: NO_FILE },
  'specs.knowledgeConnections.pairingCode': { none: "a code for the program in the company's network, and nothing of a file" },
  'specs.knowledgeConnections.pause': { quiet: () => ['POST', ofConnection('/pause')] },
  'specs.knowledgeConnections.lookAfter': { quiet: () => ['POST', ofConnection('/look-after')] },
  'specs.knowledgeConnections.resume': { quiet: () => ['POST', ofConnection('/resume')] },
  'specs.knowledgeConnections.places': { none: 'the places of the document system, asked there, for who manages connections' },
  'specs.knowledgeConnections.findPlace': { none: 'the places of the document system, asked there, for who manages connections' },
  'specs.knowledgeConnections.createSource': { none: BEFORE_FILES },
  'specs.knowledgeConnections.choice': { quiet: () => ['GET', ofSource('/choice')] },
  'specs.knowledgeConnections.recount': { none: COUNTED },
  'specs.knowledgeConnections.discard': { none: 'answers nothing' },
  'specs.knowledgeConnections.preview': { none: BEFORE_FILES },
  'specs.knowledgeConnections.start': { none: BEFORE_FILES },
  'specs.knowledgeConnections.readers.get': { quiet: () => ['GET', ofSource('/readers')] },
  'specs.knowledgeConnections.readers.set': { quiet: () => ['PUT', ofSource('/readers'), { rule: 'source' }] },
  'specs.knowledgeConnections.originals.set': { quiet: () => ['PUT', ofSource('/originals'), { originals: 'copied' }] },
  'specs.knowledgeConnections.closedFiles': { quiet: () => ['GET', ofSource('/closed-files')] },
  'specs.knowledgeConnections.unreadFiles': { quiet: () => ['GET', `${org()}/knowledge-unread-files`] },
  'specs.knowledgeConnections.states.get': { quiet: () => ['GET', ofConnection('/states')] },
  'specs.knowledgeConnections.states.set': { quiet: () => ['PUT', ofConnection('/states'), { words: [] }] },
  'specs.knowledgeConnections.validity.set': { none: "answers the connection, whose shape `get` has; validity/__tests__/validity.integration.ts has what becomes of a restricted file's days" },
  'specs.knowledgeConnections.owner.set': { none: "answers the connection, whose shape `get` has; owners/__tests__/owners.integration.ts has what becomes of a restricted file's owner" },

  'specs.knowledgeShared.projects.get': { quiet: () => ['GET', ofSource('/projects')] },
  'specs.knowledgeShared.projects.change': { quiet: () => ['PATCH', ofSource('/projects'), { only: true }] },
  'specs.knowledgeShared.asks': { quiet: () => ['GET', `${org()}/knowledge-source-asks`] },
  'specs.knowledgeShared.ask': { quiet: () => ['PUT', inProject('/knowledge-source-ask'), { note: 'The policies of the group' }] },
  'specs.knowledgeShared.dropAsk': { none: 'answers nothing' },
}

type Args = Record<string, unknown>
const MADE_HERE = 'what people and agents wrote here: SRC-6 is about the files, and what was written from one is TRC-9 (#936)'
const NO_KNOWLEDGE = 'answers about the project, its code or the web, and never about a knowledge file'
const quoted = { exact: 'WHEN a parcel arrives THE SYSTEM SHALL write it down' }
let requests = 0
const requestId = () => `access-${++requests}-${'x'.repeat(8)}`

/** `needs_person`: TRC-9, the call waits for the person of the chat, because not everybody of the project may read the file. */
const TOOLS: Record<string, Entry<Args>> = {
  search_knowledge: { shows: () => ({ organisation: place.slug, project: 'SYN', query: 'depot', limit: 20 }) },
  // EAS-5: beside what was written here it finds files, and says how many a label keeps from it
  search_specs: { shows: () => ({ organisation: place.slug, project: 'SYN', query: 'depot', limit: 20 }) },
  read_knowledge_outline: { about: 'plan', ask: (t) => ({ organisation: place.slug, fileId: t.id }), reader: 'ok', names: true },
  read_knowledge_file: { about: 'plan', ask: (t) => ({ organisation: place.slug, fileId: t.id }), reader: 'ok', names: true },
  list_knowledge_folders: { shows: () => ({ organisation: place.slug, project: 'SYN' }) },
  view_knowledge_image: { about: 'plan', ask: (t) => ({ organisation: place.slug, fileId: t.id, picture: 1 }), reader: 'ok' },
  create_knowledge_note: { none: 'is not a tool of a chat: the note it makes takes the way of `specs.knowledge.project.createNote`' },
  suggest_knowledge_change: { none: 'is not a tool of a chat, and a note is written here: no source has it' },
  get_work_item: { shows: () => ({ organisation: place.slug, item: place.item }) },
  list_open_points: { shows: () => ({ organisation: place.slug, project: 'SYN', point: `OP-${place.openPoint}` }) },
  suggest_spec_change: { about: 'plan', ask: (t) => ({ organisation: place.slug, document: place.requirements, kind: 'replace', quote: quoted, text: 'WHEN a parcel arrives THE SYSTEM SHALL name its keeper', note: 'The plan says so', sources: [{ anchor: '1.1', fileId: t.id, quote: SAID }], requestId: requestId() }), reader: 'needs_person' },
  // PGE-7: a statement of a one-page summary that rests on a file
  propose_summary: { about: 'plan', ask: (t) => ({ statements: [{ part: 'what', text: 'The depot moves.', sources: [`kb:${t.id}`] }], requestId: requestId() }), reader: 'ok' },
  propose_document: {
    about: 'plan',
    ask: (t) => ({ type: 'spec', title: 'Depot moves', markdown: '# Requirements Document\n\n## Requirement 1: Move\n\n### Acceptance Criteria\n\n1. THE SYSTEM SHALL move the depot in June\n', sources: [{ anchor: '1.1', fileId: t.id, quote: SAID }], summary: 'A spec', requestId: requestId() }),
    reader: 'ok',
  },
  propose_open_point: {
    about: 'plan',
    ask: (t) => ({ title: 'When does the depot move?', sides: [{ fileId: t.id, quote: SAID }, { fileId: open.twin, quote: SHARED[0] }], requestId: requestId() }),
    reader: 'needs_person',
  },
  // IMP-9: a finding needs words of the vendor's notes, which are this file
  check_platform_upgrade: { about: 'plan', ask: (t) => ({ findings: [{ component: place.component, verdict: 'touched', reason: 'It reads the old address', fileId: t.id, quote: SAID }], requestId: requestId() }), reader: 'needs_person' },
  // LNK-1: with a page in `of`, the file is a source without a name for who may not open it (specs/__tests__/connections.integration.ts)
  get_connections: { about: 'plan', ask: (t) => ({ organisation: place.slug, project: 'SYN', of: `knowledge:${t.id}`, depth: 3 }), reader: 'ok', names: true },
  // NXT-1: a list of actions from the notes of a meeting, which are a file. This organisation allows no action elsewhere: a reader is told so, nobody else learns that the file is there
  look_what_follows: { about: 'plan', ask: (t) => ({ organisation: place.slug, project: 'SYN', meeting: t.id }), reader: 'forbidden' },
  // a source keeps the file: a reader is told so, and nobody else learns that it is there
  propose_move: { about: 'plan', ask: (t) => ({ knowledgeFile: t.id, parent: null, summary: 'Out of the folder', requestId: requestId() }), reader: 'invalid_input' },

  whoami: { none: NO_KNOWLEDGE },
  list_projects: { none: NO_KNOWLEDGE },
  list_work_items: { none: 'an item in a list has no linked files: get_work_item has them' },
  list_done_work_items: { none: 'an item in a list has no linked files: get_work_item has them' },
  // CWK-8: the item by its key and title, and why it is next
  get_next_work_item: { none: 'an item in a list has no linked files: get_work_item has them' },
  start_next_work_item: { none: 'an item in a list has no linked files: get_work_item has them' },
  list_spec_documents: { none: NO_KNOWLEDGE },
  read_spec_document: { rests: () => ({ organisation: place.slug, document: place.requirements }) },
  read_programme_state: { none: 'the numbers of the projects of a programme' },
  write_programme_week: { none: 'writes the page about a week of a programme' },
  propose_difference_reasons: { none: 'reasons for differences between two runs' },
  note_for_next_run: { none: "a run's own words for the next run of its automation" },
  note_only_on_paper: { none: 'what a long recovery run found in no code; its page shows each to who may read the file (recovery/__tests__/run-sources.integration.ts)' },
  read_run_page: { none: 'the draft of a page that the same run wrote for the same person; what its answer read of files counts as read by whoever reads it (recovery/__tests__/run-branches.integration.ts)' },
  read_learning_places: { none: 'where people corrected the agents: chats they shared, comments, suggestions and runs of the project; nothing of a knowledge page' },
  note_learning_patterns: { none: "a run's own words for its second answer" },
  propose_improvement: { none: 'a proposal for a skill of the project' },
  read_code_file_as_rules: { none: 'a file of a repository' },
  read_config_tables: { none: 'rows of a table that a person imported into the project; they are no knowledge files' },
  read_frames: { none: 'the frames in Figma that requirements rest on; they are no knowledge files' },
  list_topics: { none: 'the topics of a project, and passages of the documents written here' },
  record_topics: { none: 'what the documents written here say about a topic' },
  record_requirement_cases: { none: 'which criteria of a page written here answer a case' },
  read_wireframe: { none: MADE_HERE },
  read_spec_index: { none: 'the folders, the documents written here and their headings' },
  read_connected_system: { none: 'asks another system of the organisation, whose answer is no knowledge file' },
  read_chat_attachment: { none: "a file the person attached to their own question: it is not among the project's files" },
  list_skills: { none: NO_KNOWLEDGE },
  read_skill: { none: NO_KNOWLEDGE },
  list_terms: { none: MADE_HERE },
  list_quality_questions: { none: NO_KNOWLEDGE },
  list_measurements: { none: NO_KNOWLEDGE },
  read_parity_folder: { none: MADE_HERE },
  list_parity: { none: MADE_HERE },
  list_tracker_items: { none: 'tickets of a tracker, copied by another connection' },
  read_tracker_item: { none: "a ticket with its comments, and which of its files are in Knowledge: those are the project's own, like an upload" },
  read_ticket_file: { none: "brings a file of a ticket into Knowledge, where it is the project's own, like an upload" },
  list_repository_templates: { none: NO_KNOWLEDGE },
  read_repository_wiki: { none: 'pages written from the code of a repository, which rest on no knowledge file' },
  read_demand_section: { none: MADE_HERE },
  list_demands: { none: MADE_HERE },
  list_change_requests: { none: MADE_HERE },
  read_shared_chats: { none: MADE_HERE },
  search_web: { none: NO_KNOWLEDGE },
  read_web_page: { none: NO_KNOWLEDGE },
  list_feedback_themes: { none: NO_KNOWLEDGE },
  get_feedback_item: { none: NO_KNOWLEDGE },
  get_feedback_theme: { none: NO_KNOWLEDGE },
  list_document_comments: { shows: () => ({ organisation: place.slug, document: place.requirements }) },
  list_test_cases: { none: MADE_HERE },
  get_test_case: { none: MADE_HERE },
  get_code_coverage: { none: NO_KNOWLEDGE },
  get_spec_impact: { none: 'names code, documents, rules and work items: the sources it starts from are places in the code' },
  get_code_index_status: { none: NO_KNOWLEDGE },
  open_repository: { none: NO_KNOWLEDGE },
  get_push_changes: { none: NO_KNOWLEDGE },
  list_linked_documents: { none: NO_KNOWLEDGE },
  list_live_features: { none: NO_KNOWLEDGE },
  search_code_all: { none: NO_KNOWLEDGE },
  open_code_release: { none: NO_KNOWLEDGE },
  compare_code_releases: { none: NO_KNOWLEDGE },
  get_document_changes: { none: MADE_HERE },
  list_backlinks: { none: MADE_HERE },
  update_work_item_status: { none: NO_KNOWLEDGE },
  link_pull_request: { none: NO_KNOWLEDGE },
  add_comment: { none: MADE_HERE },
  // RVW-1: a finding names the place that says something else, which may be the file
  comment_on_document: { about: 'plan', ask: (t) => ({ organisation: place.slug, document: place.requirements, quote: quoted, body: `The plan says otherwise (${requestId()})`, kind: 'contradicts', other: { fileId: t.id, quote: SAID } }), reader: 'needs_person' },
  report_difference: { none: MADE_HERE },
  propose_work_items: { none: MADE_HERE },
  propose_rename: { none: NO_KNOWLEDGE },
  propose_structure: { none: 'divides the specification into folders; knowledge files are not in them' },
  propose_delete: { none: 'deletes no knowledge file' },
  propose_work_item_changes: { none: MADE_HERE },
  propose_wireframe: { none: MADE_HERE },
  propose_contract: { none: MADE_HERE },
  propose_cutover: { none: MADE_HERE },
  propose_closing: { none: 'the list for closing an old system, and passages of the documents written here' },
  propose_question_sets: { none: 'questions and answers of people, open points by their titles, and topics' },
  propose_merge: { none: 'the features and rules of products that become one: documents written here' },
  propose_test_cases: { none: MADE_HERE },
  suggest_quality_targets: { none: MADE_HERE },
  suggest_measured_targets: { none: MADE_HERE },
  suggest_from_copy: { none: MADE_HERE },
  propose_demands: { none: MADE_HERE },
  propose_demand_links: { none: MADE_HERE },
  propose_goal_links: { none: MADE_HERE },
  propose_parity: { none: MADE_HERE },
  propose_terms: { none: MADE_HERE },
  propose_test_links: { none: MADE_HERE },
  propose_test_data: { none: 'rows that the service makes up' },
  propose_drawing: { none: MADE_HERE },
  read_drawing: { none: MADE_HERE },
  ask_questions: { none: MADE_HERE },
  // what waits is documents, work and comments made here; a clause of a tender goes with its file (home-waits-agent.integration.ts)
  read_what_waits: { none: MADE_HERE },
  report_security_finding: { none: NO_KNOWLEDGE },
  get_workflow_state: { none: MADE_HERE },
  set_workflow_state: { none: MADE_HERE },
  file_bug: { none: MADE_HERE },
  record_test_result: { none: MADE_HERE },
  read_program: { none: MADE_HERE },
  record_screen: { none: MADE_HERE },
  record_try: { none: MADE_HERE },
  note_program: { none: MADE_HERE },
  read_package: { none: "the files of a project of Studio, which no knowledge file is one of" },
  read_package_format: { none: NO_KNOWLEDGE },
  read_business_map: { none: 'the entries of the business map of a project of Studio' },
  read_documents: { none: 'the documents that the person gave to a chat with the assistant of Studio, which are not in Knowledge' },
  read_test_report: { none: 'the test report of a project of Studio' },
  read_ready_connections: { none: 'the catalogue of ready connections, which is a part of the product' },
  propose_systems: { none: 'what the catalogue and the business map of a project of Studio name' },
  propose_package_change: { none: 'a draft over the files of a project of Studio' },
  submit_feedback: { none: NO_KNOWLEDGE },
  create_work_item: { none: MADE_HERE },
  update_work_item: { none: MADE_HERE },
  create_feedback_theme: { none: NO_KNOWLEDGE },
  triage_feedback: { none: NO_KNOWLEDGE },
  update_feedback_theme: { none: NO_KNOWLEDGE },
  merge_feedback_themes: { none: NO_KNOWLEDGE },
}

/** What rests on a file elsewhere: `reader` false is an answer that names it to nobody. */
const ELSEWHERE: Record<string, { ask: () => Call; reader: boolean }> = {
  'the sources of a requirement': { ask: () => ['GET', `${org()}/documents/${place.requirements}/sources`], reader: true },
  'the sources to check of the project': { ask: () => ['GET', inProject('/sources-to-check')], reader: true },
  // TRC-5: what the question is about, and who keeps the file; source-questions.integration.ts has who may ask
  'the questions about sources that wait': { ask: () => ['GET', inProject('/source-questions')], reader: true },
  'the comments of a document': { ask: () => ['GET', `${org()}/documents/${place.requirements}/comment-threads`], reader: true },
  'the documents and demands of a requirement': { ask: () => ['GET', `${org()}/documents/${place.requirements}/demands`], reader: false },
  'the versions a document had elsewhere, with their proof': { ask: () => ['GET', `${org()}/documents/${place.requirements}/past-versions`], reader: true },
  'what a document mentions': { ask: () => ['GET', `${org()}/documents/${place.requirements}/mentions`], reader: true },
  'an open point': { ask: () => ['GET', inProject(`/open-points/${place.openPoint}`)], reader: true },
  'the open points': { ask: () => ['GET', inProject('/open-points')], reader: true },
  'a work item': { ask: () => ['GET', `${org()}/work-items/${place.item}`], reader: false },
  'what a work item links to': { ask: () => ['GET', `${org()}/work-items/${place.item}/context`], reader: true },
  'what a work item could link to': { ask: () => ['GET', inProject('/context-targets?kind=knowledge_file&q=Falkensee')], reader: true },
  'the work items that link to the file': { ask: () => ['GET', inProject(`/work-items?linkedTo=${secret.plan.id}`)], reader: false },
  'the demands of a list': { ask: () => ['GET', inProject('/demand-lists')], reader: true },
  'an upgrade of a platform with the file as its notes': { ask: () => ['GET', inProject(`/platform/upgrades/${place.upgrade}`)], reader: true },
  'what the notes of an upgrade name': { ask: () => ['GET', inProject(`/platform/objects?upgradeId=${place.upgrade}&limit=50`)], reader: true },
  'a chat about the file': { ask: () => ['GET', `${org()}/agent-chats/${place.chat}`], reader: false },
  'the stored object': { ask: () => ['GET', `${org()}/objects/${place.object}`], reader: true },
  'the address of the stored object': { ask: () => ['GET', `${org()}/objects/${place.object}/download-url`], reader: true },
  "the organisation's standards": { ask: () => ['GET', `${org()}/standards`], reader: true },
  "the project's home": { ask: () => ['GET', inProject('/home')], reader: false },
  // TRC-9: an agent wrote it for the editor, and nobody has let it through yet; the mark says how many files, and no name
  'the texts that wait for a person': { ask: () => ['GET', inProject('/held-texts')], reader: true },
  'what is connected to a document': { ask: () => ['GET', inProject(`/connections?of=document:${place.requirements}&depth=3`)], reader: true },
  'what a document rests on': { ask: () => ['GET', `${org()}/documents/${place.requirements}/restricted-sources`], reader: false },
  // #1865: it says what was done with the file, and which it is only to who may open it
  "the project's activity": { ask: () => ['GET', inProject('/activity?limit=100')], reader: true },
  "the organisation's activity": { ask: () => ['GET', `${org()}/activity?limit=100`], reader: false },
  'the audit log': { ask: () => ['GET', `${org()}/audit-events?limit=100`], reader: false },
  'a search of the documents': { ask: () => ['GET', `${org()}/specs-search?q=${WORD}`], reader: false },
}

// ── the world ────────────────────────────────────────────────────────────────

/** The app with every switch on. */
let app: WorldApp
let collab: CollabService | undefined
/** The document system of the files: what it says of who may read them (SRC-6.3). */
const library = new MemoryConnector('confluence_cloud')
/** Who asks and may not read the files. */
let others: Array<{ who: string; person: Person | null; token?: string }> = []

const jobCtx = () => ({ orgId: A, db: w.t.db, log: w.deps.logger, signal: new AbortController().signal, attempt: 1, maxAttempts: 3, now: () => new Date(w.clock.now) })

async function convert(): Promise<void> {
  const extractor = processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 })
  const ingest = createIngestHandler(
    () => ({ objects: app.deps.objects, extractor, config: { fileMaxBytes: 50 * 1024 * 1024, versionsKept: 20, ingestConcurrency: 2 }, enabled: () => true, auditSink: w.deps.auditSink }),
    conversionPlaces(() => 2),
  )
  const jobs = (await w.t.admin`select id, payload from jobs where kind = ${INGEST_JOB} and status = 'queued' order by created_at, id`) as Array<{ id: string; payload: Record<string, unknown> }>
  for (const job of jobs) {
    await ingest(job.payload, jobCtx())
    await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
  }
}

/** Uploads a file through the routes, as a person. */
async function add(name: string, bytes: Uint8Array, contentType: string, where: 'org' | 'project'): Promise<string> {
  const res = await app.call(P.owner, 'POST', where === 'org' ? `${org()}/knowledge` : inProject('/knowledge'), { files: [{ name, contentType, sizeBytes: bytes.byteLength, sha256: sha(bytes) }] })
  expect([res.status, res.body.error]).toEqual([201, undefined])
  const sent = res.body.uploads[0] as { fileId: string; objectId: string; url: string; headers: Record<string, string> }
  expect((await app.fetch(sent.url, { method: 'PUT', headers: { ...sent.headers, 'content-length': String(bytes.byteLength) }, body: bytes })).status).toBe(200)
  expect((await app.call(P.owner, 'POST', `${org()}/objects/${sent.objectId}/complete`)).status).toBe(200)
  await app.deps.objects.verify(A, sent.objectId)
  return sent.fileId
}

const text = (s: string) => new TextEncoder().encode(s)
const markdown = (title: string, first: string) => text(`# ${title}\n\n${first}\n\n${SHARED.join('\n\n')}\n`)

beforeAll(async () => {
  await openSyncWorld('access')
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map(FLAGS.map((f) => [f.key, { enabled: true, percent: 100 }]))), logger: createCapturingLogger().logger })
  await flags.refresh()
  app = w.app({ deps: { flags, knowledgeConnectors: depsWith([library]).connectors } })
  await ensureInternalAgentClient(w.t.db)
  collab = await startCollab({ db: w.t.db, config: w.config.specsCollab, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
  const [slug] = (await w.t.admin`select slug from organizations where id = ${A}`) as Array<{ slug: string }>
  place.slug = slug!.slug
  place.connection = Bun.randomUUIDv7()
  await w.t.db.withOrg(A, (tx) =>
    insertConnection(tx, app.deps.keys.encryptForOrg, {
      id: place.connection,
      kind: 'confluence_cloud',
      name: 'Library',
      config: { address: 'https://acme.atlassian.test', credential: 'token', places: [] },
      credential: { token: 'made-up' },
      expiresAt: null,
      problem: null,
      checkedAt: new Date(w.clock.now),
      createdBy: P.owner.userId,
    }),
  )
  place.source = await connected({ readersRule: 'source', kind: 'confluence_cloud', name: 'Library', connectionId: place.connection })
  place.orgSource = await connected({ readersRule: 'source', kind: 'confluence_cloud', name: 'Policies', projectId: null, connectionId: place.connection })

  // the files, as a person would add them, and then as a source has them
  const plan = wordFile({
    body: [heading('Falkensee'), p(SAID), ...SHARED.map((s) => p(s)), p(`${run('The form: ')}${wordPicture('r0')}`)].join(''),
    files: { ...wordRelationships({ r0: 'media/one.png' }), 'word/media/one.png': PNG },
  })
  const planId = await add('Falkensee plan.docx', plan, DOCX, 'project')
  const textId = await add('Falkensee notes.md', markdown('Falkensee notes', SAID), 'text/markdown', 'project')
  const spareId = await add('Falkensee spare.md', markdown('Falkensee spare', SAID), 'text/markdown', 'project')
  const heldId = await add('Falkensee staff.md', text(`# Falkensee staff\n\n${SAID} Ask anna.brandtner@web-post.net or j.oezkan@web-post.net.\n`), 'text/markdown', 'project')
  const policyId = await add('Falkensee policy.md', markdown('Falkensee policy', SAID), 'text/markdown', 'org')
  open.twin = await add('Depot.md', markdown('Depot', 'The depot stays where it is.'), 'text/markdown', 'project')
  open.orgTwin = await add('Depots.md', markdown('Depots', 'Every depot stays where it is.'), 'text/markdown', 'org')
  usePersonalDataSwitch(() => true)
  useOwnersSwitch(() => true)
  await convert()
  const folders = { project: Bun.randomUUIDv7(), org: Bun.randomUUIDv7() }
  await w.t.admin`insert into knowledge_folders (id, org_id, project_id, name, created_by) values (${folders.project}, ${A}, ${project}, 'Falkensee folder', null), (${folders.org}, ${A}, null, 'Falkensee folder', null)`
  for (const [id, sourceId, folderId, n] of [
    [planId, place.source, folders.project, 1],
    [textId, place.source, folders.project, 2],
    [policyId, place.orgSource, folders.org, 3],
    [spareId, place.source, folders.project, 4],
    [heldId, place.source, folders.project, 5],
  ] as const) {
    await w.t.admin`
      update knowledge_files set source_id = ${sourceId}, external_id = ${`ext-secret-${n}`}, source_url = ${`https://secret.docs.test/${n}`}, source_state = 'current', folder_id = ${folderId}, created_by = null
      where id = ${id}`
  }
  Object.assign(secret, { plan: { id: planId, externalId: 'ext-secret-1' }, text: { id: textId, externalId: 'ext-secret-2' }, spare: { id: spareId, externalId: 'ext-secret-4' }, held: { id: heldId, externalId: 'ext-secret-5' }, policy: { id: policyId, externalId: 'ext-secret-3' }, folder: { id: folders.project, externalId: '' } })

  const [seen] = (await w.t.admin`select pictures->0->>'key' as key from knowledge_versions where file_id = ${planId}`) as Array<{ key: string }>
  place.picture = seen!.key

  // one page that was read by the server, a described picture, near-copies (../copies/compare-job.ts finds these)
  await w.t.admin`insert into knowledge_pages (org_id, file_id, version, page, state, text, read_text, confidence) values (${A}, ${planId}, 1, 1, 'read', ${SAID}, ${SAID}, 0.9)`
  await w.t.admin`insert into knowledge_picture_descriptions (org_id, file_id, picture_key, state, by_agent, description) values (${A}, ${planId}, ${place.picture}, 'proposed', true, ${`The ${WORD} form`})`
  for (const [a, b] of [
    [planId, open.twin],
    [textId, open.twin],
    [policyId, open.orgTwin],
  ] as const) {
    const [first, second] = a < b ? [a, b] : [b, a]
    await w.t.admin`insert into knowledge_similar_files (org_id, file_id, other_id, agreement) values (${A}, ${first}, ${second}, 95)`
  }

  // the plan was written down from a recording that is kept beside it (../recordings)
  const recording = Bun.randomUUIDv7()
  await w.t.admin`
    insert into objects (id, org_id, class, bucket, key, owner_ref, file_name, content_type, size_bytes, state, created_by, ready_at)
    values (${recording}, ${A}, 'knowledge_recording', 'objects', ${`${A}/knowledge_recording/${recording}`}, ${`knowledge_file:${planId}`}, 'Falkensee meeting.mp3', 'audio/mpeg', 5, 'ready', ${P.owner.userId}, now())`
  await w.t.admin`insert into knowledge_recordings (org_id, file_id, version, content_type, size_bytes, agreed_by, seconds, finished_at, object_id) values (${A}, ${planId}, 1, 'audio/mpeg', 5, ${P.owner.userId}, 60, now(), ${recording})`

  // what rests on the restricted file: a requirement, a work item, an open point. The Owner made them before the file had readers
  const actor = { userId: P.owner.userId, source: 'person' as const }
  const sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const spec = await w.t.db.withOrg(
    A,
    (tx) => createSpec(tx, sctx, actor, project, { name: 'Parcels', type: 'feature', markdown: { requirements: '# Requirements Document\n\n## Requirement 1: Parcels\n\n### Acceptance Criteria\n\n1. WHEN a parcel arrives THE SYSTEM SHALL write it down\n' } }),
    { userId: P.owner.userId },
  )
  place.requirements = spec.documents.find((d) => d.kind === 'requirements')!.id
  const made = async (path: string, body: unknown) => {
    const res = await app.call(P.owner, 'POST', path, body)
    expect([path, res.status, res.body.error]).toEqual([path, 201, undefined])
    return res.body
  }
  place.item = (await made(inProject('/work-items'), { title: 'Move the depot' })).key
  const rests = await made(`${org()}/documents/${place.requirements}/sources`, { anchor: '1.1', target: { kind: 'knowledge', fileId: planId, quote: SAID } })
  await w.t.admin`update knowledge_files set owner_label = 'Falkensee keepers' where id = ${planId}`
  await made(`${org()}/documents/${place.requirements}/sources/${rests.id}/question`, { question: 'Which June?' })
  await made(`${org()}/work-items/${place.item}/knowledge-links`, { fileId: planId })
  secret.link = { id: (await made(`${org()}/documents/${place.requirements}/knowledge-links`, { fileId: planId })).link.id, externalId: '' }
  await made(`${org()}/work-items/${place.item}/knowledge-links`, { fileId: open.twin })
  place.openPoint = (await made(inProject('/open-points'), { title: 'Does the depot move?', sides: [{ target: { kind: 'knowledge', fileId: planId, quote: SAID } }, { target: { kind: 'knowledge', fileId: open.twin, quote: SHARED[0] } }] })).point.number

  await made(`${org()}/documents/${place.requirements}/comment-threads`, { anchor: { type: 'quote', quote: quoted }, body: 'Another month?', kind: 'contradicts', other: { type: 'file', fileId: planId, quote: SAID } })
  await made(`${org()}/documents/${place.requirements}/past-versions`, { version: '0.9', datedOn: '2025-03-01', author: 'Ada Example', approvedBy: null, approvedOn: null, meaning: null, fileId: planId, url: null })
  await made(inProject('/demand-lists'), { name: 'Tender', fileIds: [planId] })
  await made(`${org()}/standards`, { fileId: policyId })
  place.chat = (await made(inProject('/agent-chats'), { context: { kind: 'knowledgeFile', fileId: planId } })).chat.id
  await w.t.admin`
    insert into spec_document_mentions (id, org_id, project_id, document_id, position, target_kind, target_ref, href)
    values (${Bun.randomUUIDv7()}, ${A}, ${project}, ${place.requirements}, 0, 'knowledge', ${planId}, ${`/o/${place.slug}/specs/p/SYN/knowledge/${planId}`})`
  const [stored] = (await w.t.admin`select object_id as id from knowledge_versions where file_id = ${planId}`) as Array<{ id: string }>
  place.object = stored!.id

  // TRC-2: a later version said it in other words, and nobody has looked at the requirement since
  await w.t.admin`
    insert into requirement_source_files (source_id, org_id, project_id, file_id, passage, passage_key, state, changed_at, was, now_file_id, now_version, now_heading_path, now_passage, now_key, now_quote)
    select id, org_id, project_id, file_id, ${SAID}, ${sha(text('before'))}, 'changed', now(), ${SAID}, file_id, 1, '{}', ${`${SAID} No, in July.`}, ${sha(text('after'))}, ${`${SAID} No, in July.`} from requirement_sources where org_id = ${A} and file_id = ${planId}
    on conflict (source_id) do update set state = excluded.state, changed_at = excluded.changed_at, was = excluded.was, now_file_id = excluded.now_file_id, now_version = excluded.now_version,
      now_heading_path = excluded.now_heading_path, now_passage = excluded.now_passage, now_key = excluded.now_key, now_quote = excluded.now_quote`

  // IMP-9: the notes of an upgrade that was compared, and what they name of a component
  place.upgrade = Bun.randomUUIDv7()
  place.component = Bun.randomUUIDv7()
  const inventory = Bun.randomUUIDv7()
  const repository = Bun.randomUUIDv7()
  await w.t.admin`
    insert into vendor_inventories (id, org_id, project_id, state, asked_at, taken_at, object_count, summary, repositories)
    values (${inventory}, ${A}, ${project}, 'ready', now(), now(), 1, ${JSON.stringify({ ways: { salesforce: { apex: 1 } }, versions: [] })}::text::jsonb, ${JSON.stringify([{ repositoryId: repository, gitRepositoryId: repository, fullName: 'acme/crm', commitSha: null, files: 1, others: 0, note: null, listed: true }])}::text::jsonb)`
  await w.t.admin`
    insert into vendor_objects (id, org_id, project_id, inventory_id, repository_id, key, platform, type, name, class, way, files, file_count, uses, print)
    values (${place.component}, ${A}, ${project}, ${inventory}, ${repository}, 'ApexClass Depot', 'salesforce', 'ApexClass', 'Depot', 'custom', 'apex', '{classes/Depot.cls}', 1, ${`{${WORD}}`}, 'p')`
  await w.t.admin`
    insert into vendor_upgrades (id, org_id, project_id, platform, name, state, inventory_id, asked_at, compared_at, created_at, updated_at)
    values (${place.upgrade}, ${A}, ${project}, 'salesforce', 'Spring', 'ready', ${inventory}, now(), now(), now(), now())`
  await w.t.admin`insert into vendor_upgrade_notes (org_id, project_id, upgrade_id, file_id, place, state, version, passages) values (${A}, ${project}, ${place.upgrade}, ${planId}, 0, 'read', 1, 3)`
  await w.t.admin`
    insert into vendor_upgrade_findings (org_id, project_id, upgrade_id, repository_id, object_key, verdict, found, names)
    values (${A}, ${project}, ${place.upgrade}, ${repository}, 'ApexClass Depot', 'touched', 'touched', ${JSON.stringify([{ name: 'Falkensee', goes: true, file: planId, passage: 0 }])}::text::jsonb)`

  // TRC-9: a text that an agent wrote from it waits for the editor
  await w.t.admin`
    insert into spec_held_texts (id, org_id, project_id, person_id, origin, caller, tool, content, file_ids, expires_at)
    values (${Bun.randomUUIDv7()}, ${A}, ${project}, ${P.editor.userId}, 'program', 'token:x', 'add_comment', ${JSON.stringify({ arguments: { text: SAID } })}::text::jsonb, ${`{${planId}}`}::uuid[], now() + interval '5 years')`

  // from now on the editor alone may open them there
  await readBy()

  const at = new Date(w.clock.now)
  const { token } = await w.t.db.withOrg(A, (tx) =>
    insertToken(tx, { kind: 'service', userId: null, name: 'script', scopes: ['knowledge:read', 'knowledge:write'], serviceRole: 'admin', createdBy: P.editor.userId, createdAt: at, expiresAt: new Date(at.getTime() + 300 * 86_400_000) }),
  )
  others = [
    { who: 'the organisation’s Owner', person: P.owner },
    { who: 'an Admin', person: P.admin },
    { who: 'a viewer', person: P.viewer },
    { who: 'somebody of another organisation', person: P.outsider },
    { who: 'a service token of the reader', person: null, token },
  ]
}, 180_000)

afterAll(async () => {
  await collab?.close()
  await w?.close()
})

// a new hour for each test: no limit of requests is met
beforeEach(() => {
  w.clock.now += 3_601_000
})

// ── helpers ──────────────────────────────────────────────────────────────────

interface Answer {
  status: number | string
  /** The body as text, without what differs from request to request. */
  said: string
}

const steady = (s: string) =>
  s
    .replace(/"requestId":"[^"]*"/g, '"requestId":""')
    .replace(/(X-Amz-[A-Za-z]+|expires|signature|sig|token)=[^&"\\]+/gi, '$1=')
    .replace(/"expiresAt":"[^"]*"/g, '"expiresAt":""')

async function askAs(asker: { person: Person | null; token?: string }, [method, path, body]: Call): Promise<Answer> {
  const res = await app.call(asker.person, method, path, body, asker.token ? { authorization: `Bearer ${asker.token}` } : {})
  // a download's address and name stand in the headers
  const headers = ['location', 'content-disposition'].map((h) => res.headers.get(h) ?? '').join(' ')
  return { status: res.status, said: steady(`${decodeURIComponent(headers)} ${res.text}`) }
}

/** What tells of a restricted file in an answer: a sign of it, or its id. */
const traces = (said: string, but: readonly string[] = []) => [...SIGNS, ...Object.values(secret).map((t) => t.id)].filter((s) => !but.includes(s) && said.toLowerCase().includes(s.toLowerCase()))

/** The restricted files and all that hangs on them, as one value. */
const kept = async (but: readonly string[] = []) =>
  JSON.stringify(
    await w.t.admin`
      select (select jsonb_agg(to_jsonb(f) - 'updated_at' - ${`{${but.join(',')}}`}::text[] order by f.id) from knowledge_files f where f.id = any(${`{${[secret.plan.id, secret.text.id, secret.spare.id, secret.held.id, secret.policy.id, open.twin].join(',')}}`}::uuid[])) as files,
        (select jsonb_agg(l order by l.id) from knowledge_links l where l.org_id = ${A}) as links, (select count(*)::int from knowledge_versions where org_id = ${A}) as versions,
        (select jsonb_agg(d order by d.id) from knowledge_folders d where d.org_id = ${A}) as folders, (select jsonb_agg(s) from knowledge_similar_files s where s.org_id = ${A}) as similar_files,
        (select jsonb_agg(p) from knowledge_pages p where p.org_id = ${A}) as pages, (select jsonb_agg(p) from knowledge_picture_descriptions p where p.org_id = ${A}) as pictures,
        (select count(*)::int from requirement_sources where org_id = ${A}) as sources, (select count(*)::int from open_points where org_id = ${A}) as points,
        (select count(*)::int from spec_suggestions where org_id = ${A}) as suggestions`,
  )

/** Runs `work` in a world where the restricted files are not there, and what rests on them neither. */
async function without<T>(work: () => Promise<T>): Promise<T> {
  const ids = `{${[secret.plan.id, secret.text.id, secret.spare.id, secret.held.id, secret.policy.id].join(',')}}`
  await w.t.admin`create table access_before as select id, status from knowledge_files where id = any(${ids}::uuid[])`
  await w.t.admin`update knowledge_files set status = 'deleted' where id = any(${ids}::uuid[])`
  try {
    return await work()
  } finally {
    await w.t.admin`update knowledge_files f set status = b.status from access_before b where b.id = f.id`
    await w.t.admin`drop table access_before`
  }
}

/** The source was asked a moment ago, or `minutes` ago, and said that the editor alone may open the files. */
async function readBy(minutes = 0): Promise<void> {
  await w.t.db.withOrg(A, async (tx) => {
    for (const [sourceId, ids] of [
      [place.source, [secret.plan.id, secret.text.id, secret.spare.id, secret.held.id]],
      [place.orgSource, [secret.policy.id]],
    ] as const) {
      const people = await storePrincipals(tx, sourceId, [{ kind: 'person', externalId: 'u-1', address: P.editor.email.toUpperCase(), signIn: null }])
      await setFileAccess(tx, ids, await readerList(tx, sourceId, [[people.get('u-1')!]]))
      await noteChecked(tx, ids, new Date(Date.now() - minutes * 60_000))
    }
  })
}

const named = <A>(table: Record<string, Entry<A>>, has: string) => Object.entries(table).filter(([, e]) => has in e)

// ── the tables hold everything ───────────────────────────────────────────────

describe('the tables', () => {
  test('name every route of the knowledge files, of their connections, labels and removal, and of sharing them, of a private area, of the tree, and no other', () => {
    expect(Object.keys(ROUTES).sort()).toEqual([...Object.keys(SPECS_KNOWLEDGE_ROUTES), ...Object.keys(KNOWLEDGE_CONNECTION_ROUTES), ...Object.keys(KNOWLEDGE_SHARED_ROUTES), ...Object.keys(KNOWLEDGE_REMOVAL_ROUTES), ...Object.keys(KNOWLEDGE_LABEL_ROUTES), ...Object.keys(KNOWLEDGE_PRIVATE_ROUTES), ...Object.keys(KNOWLEDGE_TREE_ROUTES)].sort())
  })

  test('name every tool of the MCP server, and no other', () => {
    expect(Object.keys(TOOLS).sort()).toEqual(Object.keys(SPECS_MCP_TOOLS).sort())
  })

  test('no tool that takes or answers the id of a knowledge file is left out', () => {
    const fields = (value: unknown, out: Set<string>): Set<string> => {
      if (value === null || typeof value !== 'object') return out
      for (const [key, inner] of Object.entries(value)) {
        if (key === 'properties') for (const name of Object.keys(inner as object)) out.add(name)
        fields(inner, out)
      }
      return out
    }
    const said = (name: string) => {
      const { input, output } = SPECS_MCP_TOOLS[name as keyof typeof SPECS_MCP_TOOLS]
      return [input, output].reduce((out, schema) => fields(z.toJSONSchema(schema, { unrepresentable: 'any', io: 'input' }), out), new Set<string>())
    }
    const withFiles = Object.keys(TOOLS).filter((name) => ['fileId', 'knowledgeFile', 'knowledgeFolder'].some((f) => said(name).has(f)))
    expect(withFiles.length).toBeGreaterThan(5)
    // the note tools' files are notes, and a chat has neither tool; a ticket's files are the project's own; a run's list has a test of its own
    expect(withFiles.filter((name) => 'none' in TOOLS[name]!).sort()).toEqual(['create_knowledge_note', 'note_only_on_paper', 'read_ticket_file', 'read_tracker_item'])
  })
})

// ── an hour after the source was asked (SRC-6.3) ─────────────────────────────

describe('an hour after the source was asked, for who could read the files until now', () => {
  const WRITTEN_BY_THE_CHECK = ['access_state', 'readers_id', 'access_reason', 'access_checked_at']
  /** What the source does when it is asked. */
  const lost = () => ({ layers: [[{ kind: 'person' as const, externalId: 'u-2', address: 'somebody.else@fabrikam.test', signIn: null }]] })
  const silent = () => {
    throw new ConnectorError('unavailable')
  }
  /** A folder's name and a link follow the daily reading, as the names in every list. */
  const ofFiles = <A>(table: Record<string, Entry<A>>) => named(table, 'about').filter(([, e]) => !['folder', 'link'].includes((e as About<A>).about)) as Array<[string, About<A>]>
  const nowhere = { id: crypto.randomUUID(), externalId: 'nowhere' }

  /** Asks about one file: as if it was not there, or, when the source is silent, that it could not be asked. */
  async function aboutOne(ask: (t: Target) => Promise<Answer>, target: Target, late: number | string): Promise<void> {
    const unknown = await ask(nowhere)
    const before = await kept(WRITTEN_BY_THE_CHECK)
    await readBy(61)
    library.who = lost
    const got = await ask(target)
    expect({ ...got, said: got.said.replaceAll(target.id, nowhere.id) }).toEqual(unknown)
    await readBy(61)
    library.who = silent
    const notNow = await ask(target)
    // what they said themselves may come back
    expect([[unknown.status, late].includes(notNow.status), notNow.status, traces(notNow.said, [target.id, ...traces(unknown.said)])]).toEqual([true, notNow.status, []])
    expect(await kept(WRITTEN_BY_THE_CHECK)).toBe(before)
  }
  /** What shows several things has no words of the files; their names go with the daily reading. */
  async function amongOthers(ask: () => Promise<Answer>): Promise<void> {
    for (const says of [lost, silent]) {
      await readBy(61)
      library.who = says
      const got = await ask()
      expect([got.status, got.said.toLowerCase().includes(WORD)]).toEqual([got.status, false])
      expect([200, 'ok', 403, 404, 503]).toContain(got.status)
    }
  }

  afterAll(async () => {
    library.who = null
    await readBy()
  })

  for (const [id, { about, ask }] of ofFiles(ROUTES)) test(id, () => aboutOne((t) => askAs({ person: P.editor }, ask(t)), secret[about], 503))
  for (const [name, { about, ask }] of ofFiles(TOOLS)) test(name, () => aboutOne((t) => callTool(P.editor, name, ask(t)), secret[about], 'unavailable'))
  for (const [id, entry] of named(ROUTES, 'shows')) test(id, () => amongOthers(() => askAs({ person: P.editor }, (entry as Shows<Call>).shows())))
  for (const [name, entry] of named(TOOLS, 'shows')) test(name, () => amongOthers(() => callTool(P.editor, name, (entry as Shows<Args>).shows())))
  for (const [name, entry] of named(TOOLS, 'rests')) test(name, () => amongOthers(() => callTool(P.editor, name, (entry as Rests<Args>).rests())))
  for (const [what, { ask }] of Object.entries(ELSEWHERE)) test(what, () => amongOthers(() => askAs({ person: P.editor }, ask())))
})

// ── the routes ───────────────────────────────────────────────────────────────

describe('a route about one file', () => {
  for (const [id, entry] of named(ROUTES, 'about')) {
    const { about, ask, reader, names } = entry as About<Call>
    test(id, async () => {
      const target = secret[about]
      const nowhere = { id: crypto.randomUUID(), externalId: 'nowhere' }
      const before = await kept()
      for (const other of others) {
        const got = await askAs(other, ask(target))
        const unknown = await askAs(other, ask(nowhere))
        expect({ who: other.who, ...got, said: got.said.replaceAll(target.id, nowhere.id) }).toEqual({ who: other.who, ...unknown })
        // a source of a connection refuses this for each original, there or not
        const refused = id.endsWith('deleteFile') ? [401, 403, 404, 409] : [401, 403, 404]
        expect([other.who, got.status, refused.includes(got.status as number)]).toEqual([other.who, got.status, true])
      }
      expect(await kept()).toBe(before)

      const mine = await askAs({ person: P.editor }, ask(target))
      expect([mine.status, mine.said.slice(0, 300)]).toEqual([reader, expect.any(String)])
      if (names) expect(traces(mine.said)).not.toEqual([])
    })
  }
})

describe('a route that lists or finds', () => {
  for (const [id, entry] of named(ROUTES, 'shows')) {
    const { shows } = entry as Shows<Call>
    test(id, async () => {
      const mine = await askAs({ person: P.editor }, shows())
      expect([mine.status, traces(mine.said).length > 0 || id.includes('sources.list')]).toEqual([200, true])
      const got = new Map<string, Answer>()
      for (const other of others) got.set(other.who, await askAs(other, shows()))
      await without(async () => {
        for (const other of others) {
          const gone = await askAs(other, shows())
          const here = got.get(other.who)!
          expect([other.who, traces(here.said)]).toEqual([other.who, []])
          expect({ who: other.who, ...managed(here) }).toEqual({ who: other.who, ...managed(gone) })
        }
      })
    })
  }

  /** What who manages connections is told of a source besides: how many files there are in all. Nobody else is told. */
  const managed = (a: Answer): Answer => ({ ...a, said: a.said.replace(/"all":\{"files":\d+,"closed":\d+\}/g, '"all":{}') })

  test('only who manages connections is told how many files a source has in all', async () => {
    const all = async (person: Person) => ((await app.call(person, 'GET', inProject('/knowledge-sources'))).body.sources as Array<{ id: string; fileCount: number; readers: { all: unknown; you: string } }>).find((s) => s.id === place.source)!
    // the reader has deleted two above
    expect(await all(P.owner)).toMatchObject({ fileCount: 0, readers: { all: { files: 2, closed: 0 }, you: 'no_match' } })
    expect(await all(P.viewer)).toMatchObject({ fileCount: 0, readers: { all: null, you: 'no_match' } })
    expect(await all(P.editor)).toMatchObject({ fileCount: 2, readers: { all: null, you: 'known' } })
  })
})

describe('a route of a source or a connection', () => {
  for (const [id, entry] of named(ROUTES, 'quiet')) {
    const { quiet } = entry as Quiet<Call>
    test(id, async () => {
      const statuses = new Set<number | string>()
      for (const other of [...others, { who: 'the reader', person: P.editor }]) {
        const got = await askAs(other, quiet())
        statuses.add(got.status)
        expect([other.who, got.status, traces(got.said)]).toEqual([other.who, got.status, []])
        expect([other.who, got.said, Number(got.status) < 500]).toEqual([other.who, got.said, true])
      }
      // it was not refused to everybody for a reason that has nothing to do with this
      expect([...statuses].some((s) => s !== 403 && s !== 404)).toBe(true)
    })
  }
})

describe('a route that takes a name', () => {
  for (const [id, entry] of named(ROUTES, 'taken')) {
    const { taken, refused } = entry as Taken<Call>
    test(id, async () => {
      const before = await kept()
      for (const other of others.filter((o) => o.person === P.owner || o.person === P.admin || o.token)) {
        const got = await askAs(other, taken())
        // the note's route takes no token
        if (got.status === 401 || got.status === 403) continue
        expect([other.who, got.status, JSON.parse(got.said).error?.code]).toEqual([other.who, 409, refused])
        expect([other.who, traces(got.said, ['Falkensee'])]).toEqual([other.who, []])
        expect(got.said).not.toContain('Falkensee')
      }
      expect(await kept()).toBe(before)
    })
  }
})

describe('what rests on a file elsewhere', () => {
  // the id of a file says nothing, and what rests on it names it
  let ids: string[] = []
  beforeAll(() => {
    ids = Object.values(secret).map((t) => t.id)
  })

  for (const [what, { ask, reader }] of Object.entries(ELSEWHERE)) {
    test(what, async () => {
      for (const other of [...others, ...(reader ? [] : [{ who: 'the reader', person: P.editor }])]) {
        const got = await askAs(other, ask())
        expect([other.who, got.status, traces(got.said, ids), Number(got.status) < 500]).toEqual([other.who, got.status, [], true])
        // the Owner made all of this and may see that it is there
        if (other.person === P.owner && !what.includes('stored object')) expect(got.status).toBe(200)
        if (what.includes('stored object')) expect(got.status).toBe(other.token ? 401 : 404)
      }
      if (!reader) return
      const mine = await askAs({ person: P.editor }, ask())
      // an address of the store has no name in it
      expect([mine.status, traces(mine.said).length > 0 || what.startsWith('the address')]).toEqual([200, true])
    })
  }

  test('what a requirement rests on, as the file said it before and says it now, is in the database for the reader alone', async () => {
    const words = (person: Person) =>
      w.t.db.withOrg(A, (tx) => tx.named('test.access.passages')<{ was: string }>`select was from requirement_source_files where org_id = ${A} and file_id = ${secret.plan.id}`, { files: { userId: person.userId } })
    expect(await words(P.editor)).toEqual([{ was: SAID }])
    for (const other of [P.owner, P.admin, P.viewer]) expect(await words(other)).toEqual([])
  })

  test('an export of the organisation has the files that the one who asked for it may read, and says how many it left out', async () => {
    const exported = async (person: Person) => {
      const names: string[] = []
      const notes: string[] = []
      let rows = ''
      const ctx = {
        orgId: A,
        userId: person.userId,
        db: w.t.db,
        deps: { objects: app.deps.objects },
        signal: new AbortController().signal,
        count: () => {},
        note: (_: string, text: string) => notes.push(text),
        archive: {
          addStream: async (name: string, body: ReadableStream<Uint8Array>) => {
            names.push(name)
            const text = await new Response(body).text()
            if (name === 'tables/objects.jsonl') rows = text
          },
        },
      } as unknown as ExportPartContext
      await objectsPart(ctx)
      await tablesPart(ctx)
      return { files: names.filter((n) => n.startsWith('objects/')), notes, rows }
    }
    // the recording of the plan was deleted: it is nobody's from then on, also before its bytes are gone
    await w.t.admin`update knowledge_recordings set object_id = null, deleted_at = now() where org_id = ${A} and object_id is not null`
    const owners = await exported(P.owner)
    expect(owners.files.map((n) => n.split('-').at(-1))).toEqual(['Depot.md', 'Depots.md'])
    expect(owners.notes).toEqual([expect.stringMatching(/^knowledge files not included: [3456] /)])
    expect(traces(owners.rows, ids)).toEqual([])
    expect(owners.rows).toContain('Depot.md')
    // an Editor cannot ask for one; the rule is the same for everyone
    const readers = await exported(P.editor)
    expect(readers.files.length).toBeGreaterThan(owners.files.length)
    expect([readers.notes, readers.rows.includes('Falkensee')]).toEqual([[expect.stringMatching(/^knowledge files not included: [12] /)], true]) // the recording, and a file that waits
  })
})

// ── the tools of an agent ────────────────────────────────────────────────────

interface ToolResult {
  isError?: boolean
  structuredContent?: { code?: string }
  content: unknown[]
}

/** A tool called in an answer of `person`'s own chat of the project, on the AI connection `model`. */
async function callTool(person: Person, name: string, args: Args, model?: string): Promise<Answer> {
  const chatId = Bun.randomUUIDv7()
  const messageId = Bun.randomUUIDv7()
  await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${A}, ${project}, ${person.userId})`
  await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd) values (${messageId}, ${A}, ${chatId}, 'agent', 'streaming', 0.5)`
  // the project's writing rules count as read (SSK-2.2), with the list of cases under them: test/skill-rules.integration.ts tests those
  await w.t.db.withOrg(A, async (tx) => recordSkillReads(tx, { chatId, messageId }, await ruleSkillsOf(tx, project, true)), { name: 'test.rules_read' })
  const { accessToken } = await issueInternalAgentToken(w.t.db, { userId: person.userId, orgId: A, projectId: project, scopes: ['specs:read', 'specs:write'], ttlSeconds: 900, now: new Date(w.clock.now), turn: { chatId, messageId }, ...(model ? { model } : {}) })
  const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${accessToken}` } } }))
  try {
    const res = (await client.callTool({ name, arguments: args })) as ToolResult
    return { status: res.isError ? (res.structuredContent?.code ?? 'error') : 'ok', said: steady(JSON.stringify([res.structuredContent, res.content])) }
  } finally {
    await client.close()
  }
}

const strangers = () => [
  { who: 'the organisation’s Owner', person: P.owner },
  { who: 'a viewer', person: P.viewer },
]

describe('a tool about one file', () => {
  for (const [name, entry] of named(TOOLS, 'about')) {
    const { about, ask, reader, names } = entry as About<Args>
    test(name, async () => {
      const target = secret[about]
      const nowhere = { id: crypto.randomUUID(), externalId: 'nowhere' }
      const before = await kept()
      for (const { who, person } of strangers()) {
        const got = await callTool(person, name, ask(target))
        const unknown = await callTool(person, name, ask(nowhere))
        expect({ who, ...got, said: got.said.replaceAll(target.id, nowhere.id) }).toEqual({ who, ...unknown })
        expect([who, got.status === 'ok']).toEqual([who, false])
      }
      expect(await kept()).toBe(before)

      const mine = await callTool(P.editor, name, ask(target))
      expect([mine.status, mine.said.slice(0, 400)]).toEqual([reader, expect.any(String)])
      if (names) expect(traces(mine.said)).not.toEqual([])
    })
  }
})

describe('a tool that lists or finds', () => {
  for (const [name, entry] of named(TOOLS, 'shows')) {
    const { shows } = entry as Shows<Args>
    test(name, async () => {
      const mine = await callTool(P.editor, name, shows())
      expect([mine.status, traces(mine.said).length > 0]).toEqual(['ok', true])
      const got = new Map<string, Answer>()
      for (const { who, person } of strangers()) got.set(who, await callTool(person, name, shows()))
      await without(async () => {
        for (const { who, person } of strangers()) {
          const here = got.get(who)!
          expect([who, here.status, traces(here.said)]).toEqual([who, 'ok', []])
          expect({ who, ...here }).toEqual({ who, ...(await callTool(person, name, shows())) })
        }
      })
    })
  }
})

describe('a tool that reads what rests on a file', () => {
  for (const [name, entry] of named(TOOLS, 'rests')) {
    const { rests } = entry as Rests<Args>
    test(name, async () => {
      const mine = await callTool(P.editor, name, rests())
      expect([mine.status, traces(mine.said).length > 0]).toEqual(['ok', true])
      for (const { who, person } of strangers()) {
        const got = await callTool(person, name, rests())
        expect([who, got.status, traces(got.said)]).toEqual([who, 'ok', []])
      }
    })
  }
})

// ── a confidentiality label on the files (SRC-15) ────────────────────────────

describe('files with a confidentiality label', () => {
  const [ONE, ANOTHER] = [crypto.randomUUID(), crypto.randomUUID()]
  const label = Bun.randomUUIDv7()
  const files = () => `{${Object.values(secret).map((t) => t.id).join(',')}}`
  // awaited here: a hook that gets the query itself would wait for one that never starts
  const setRule = async (rule: string | null, connections: string[] = []) =>
    void (await w.t.admin`update knowledge_labels set rule = ${rule}, connections = ${`{${connections.join(',')}}`}::text[] where id = ${label}`)

  /** What the label lets happen, the connection the agent answers on (none: a program we do not know), and whether it gets the files. */
  const CASES: ReadonlyArray<{ what: string; rule: string | null; connections?: string[]; on: string | undefined; gets: boolean }> = [
    { what: 'not for AI', rule: 'search_only', on: ONE, gets: false },
    { what: 'nobody decided on it yet', rule: null, on: ONE, gets: false },
    { what: 'for another AI connection', rule: 'connections', connections: [ANOTHER], on: ONE, gets: false },
    { what: 'for an AI connection, asked by a program we do not know', rule: 'connections', connections: [ONE], on: undefined, gets: false },
    { what: 'for this AI connection', rule: 'connections', connections: [ANOTHER, ONE], on: ONE, gets: true },
    { what: 'allowed', rule: 'allow', on: ONE, gets: true },
    { what: 'allowed, asked by a program we do not know', rule: 'allow', on: undefined, gets: true },
  ]

  /** The tools that name a file as a source of something: what they say when it is not there for the agent. */
  const PROPOSES: Record<string, string> = { suggest_spec_change: 'source_refused', comment_on_document: 'source_refused', propose_document: 'source_refused', propose_summary: 'invalid_input', propose_open_point: 'source_refused', propose_move: 'not_found', check_platform_upgrade: 'invalid_input', look_what_follows: 'not_found' }

  beforeAll(async () => {
    await w.t.admin`insert into knowledge_labels (id, org_id, name, origin, rule) values (${label}, ${A}, 'Falkensee label', 'microsoft', 'search_only')`
    await w.t.admin`update knowledge_files set source_label_ids = array[${label}::uuid] where id = any(${files()}::uuid[])`
  })
  afterAll(async () => {
    await w.t.admin`update knowledge_files set source_label_ids = '{}' where id = any(${files()}::uuid[])`
    await w.t.admin`delete from knowledge_labels where id = ${label}`
  })

  for (const { what, rule, connections, on, gets } of CASES) {
    describe(what, () => {
      beforeAll(async () => {
        // a file by itself is shown for a minute after its source was asked: a slow computer needs longer for the tests above
        await readBy()
        await setRule(rule, connections)
      })

      for (const [name, entry] of named(TOOLS, 'about')) {
        const { about, ask, reader } = entry as About<Args>
        test(name, async () => {
          const before = await kept()
          const got = await callTool(P.editor, name, ask(secret[about]), on)
          if (gets) return expect([got.status, got.said.slice(0, 400)]).toEqual([reader, expect.any(String)])
          // a proposal repeats the sentence and the file that it came with, and says no more of either
          const proposes = name in PROPOSES
          expect([got.status, traces(got.said, [secret[about].id, ...(proposes ? [WORD] : [])])]).toEqual([proposes ? PROPOSES[name] : 'kept_by_label', []])
          expect(await kept()).toBe(before)
        })
      }
      for (const [name, entry] of [...named(TOOLS, 'shows'), ...named(TOOLS, 'rests')]) {
        test(name, async () => {
          const got = await callTool(P.editor, name, 'shows' in entry ? entry.shows() : (entry as Rests<Args>).rests(), on)
          expect([got.status, gets || traces(got.said)]).toEqual(['ok', gets || []])
          if (['search_knowledge', 'search_specs'].includes(name)) expect(Number(/"keptByLabel":(\d+)/.exec(got.said)?.[1] ?? 0) > 0).toBe(!gets)
        })
      }
    })
  }

  test('people list, find and open them as before', async () => {
    const reads = [
      ...Object.entries(ROUTES).flatMap(([id, e]) => ('about' in e ? [[id, e.ask(secret[e.about])] as const] : 'shows' in e ? [[id, e.shows()] as const] : 'quiet' in e ? [[id, e.quiet()] as const] : [])),
      ...Object.entries(ELSEWHERE).map(([what, { ask }]) => [what, ask()] as const),
    ].filter(([, [method]]) => method === 'GET')
    expect(reads.length).toBeGreaterThan(40)
    const all = async () => {
      const got = new Map<string, unknown>()
      for (const [id, call] of reads) {
        const { status, said } = await askAs({ person: P.editor }, call)
        got.set(id, [status, traces(said)])
        w.clock.now += 1_000
      }
      return got
    }
    await readBy()
    await setRule('allow')
    const before = await all()
    await setRule('search_only')
    expect(await all()).toEqual(before)
  })
})

// ── a source that is shared with another project (SRC-8) ─────────────────────

/**
 * The two sources are of the organisation now, everyone may read their files there, and they are shared with one other
 * project alone. The Editor has a role on it; a viewer, somebody of another organisation and a script have none. What was
 * made of the files in this project rests on them still. The Owner and the Admins of the organisation read each source.
 */
describe('a file of a source that is shared with another project alone', () => {
  let other = ''
  const outside = () => others.filter((o) => o.person !== P.owner && o.person !== P.admin)
  /** Everybody, also who reads the files in the other project: here the source is not shared. */
  const everybody = () => [...others, { who: 'who reads them in the other project', person: P.editor }]
  const inOther = (path: string) => `${org()}/spec-projects/${other}${path}`

  beforeAll(async () => {
    const actor = { userId: P.owner.userId, source: 'person' as const }
    const sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
    other = await w.t.db.withOrg(A, async (tx) => (await createProject(tx, sctx, actor, { name: 'Sorting', key: 'SORT', description: 'SRC-8', visibility: 'private' })).id, { userId: P.owner.userId })
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, actor, other, P.editor.userId, 'editor'), { userId: P.owner.userId })
    await readBy()
    // the reader took one of these away above
    const linked = await app.call(P.editor, 'POST', `${org()}/documents/${place.requirements}/knowledge-links`, { fileId: secret.plan.id })
    secret.link = { id: linked.body.link.id as string, externalId: '' }
    const [folder] = (await w.t.admin`select id from knowledge_folders where org_id = ${A} and project_id is null and name = 'Falkensee folder'`) as Array<{ id: string }>
    secret.folder = { id: folder!.id, externalId: '' }

    const ids = `{${place.source},${place.orgSource}}`
    await w.t.admin`update knowledge_files set readers_id = null, access_state = 'open', access_reason = null where source_id = any(${ids}::uuid[])`
    await w.t.admin`update knowledge_files set project_id = null, folder_id = ${folder!.id} where source_id = ${place.source}`
    await w.t.admin`update knowledge_chunks set project_id = null where file_id in (select id from knowledge_files where source_id = ${place.source})`
    await w.t.admin`update knowledge_sources set project_id = null, readers_rule = 'everyone' where id = any(${ids}::uuid[])`
    await w.t.admin`update knowledge_sources set shared = true where id = any(${ids}::uuid[])`
    // the project's folder, with nothing in it now
    await w.t.admin`delete from knowledge_folders where org_id = ${A} and project_id = ${project} and name = 'Falkensee folder'`
    await w.t.admin`insert into knowledge_source_projects (org_id, source_id, project_id) select ${A}, id, ${other} from knowledge_sources where id = any(${ids}::uuid[])`
  }, 60_000)

  test('is found, listed and opened in that project, by who has a role there and by the Owner', async () => {
    for (const person of [P.editor, P.owner]) {
      for (const path of ['/knowledge/search?q=depot&limit=20', `/knowledge?sourceId=${place.source}`]) {
        const got = await askAs({ person }, ['GET', inOther(path)])
        expect([got.status, traces(got.said, ['ext-secret', 'secret.docs.test']).length > 0]).toEqual([200, true])
      }
      expect((await askAs({ person }, ['GET', ofFile(secret.plan)])).status).toBe(200)
    }
  })

  test('is among the sources to check that a reader cannot open here, also of one who reads it in that project', async () => {
    for (const person of [P.owner, P.editor]) {
      const got = await app.call(person, 'GET', inProject('/sources-to-check'))
      expect([got.status, got.body.counts.all, got.body.counts.hidden]).toEqual([200, 1, 1])
    }
  })

  for (const [id, entry] of named(ROUTES, 'about')) {
    const { about, ask } = entry as About<Call>
    test(`${id}: nobody without a role there is told that it exists`, async () => {
      // the two that the reader deleted above are gone for everyone
      const target = about === 'spare' || about === 'held' ? secret.plan : secret[about]
      const nowhere = { id: crypto.randomUUID(), externalId: 'nowhere' }
      const before = await kept()
      for (const asker of outside()) {
        const got = await askAs(asker, ask(target))
        // that a link is here to something not shared is said to everyone in the project: a viewer is told that they may not take it away
        if (about === 'link' && asker.person === P.viewer) {
          expect([got.status, traces(got.said)]).toEqual([403, []])
          continue
        }
        const unknown = await askAs(asker, ask(nowhere))
        expect({ who: asker.who, ...got, said: got.said.replaceAll(target.id, nowhere.id) }).toEqual({ who: asker.who, ...unknown })
        expect([asker.who, got.status, [401, 403, 404, 409].includes(got.status as number)]).toEqual([asker.who, got.status, true])
      }
      expect(await kept()).toBe(before)
    })
  }

  /** That a link was here to something which is not shared with this project is said, and nothing of it. */
  const unshared = (a: Answer): Answer => ({ ...a, said: a.said.replace(/"notShared":\[[^\]]*\]/g, '"notShared":[]') })

  for (const [id, entry] of named(ROUTES, 'shows')) {
    const { shows } = entry as Shows<Call>
    const ofOrganisation = id.includes('.org.')
    test(`${id}: ${ofOrganisation ? 'nobody without a role there' : 'nobody, whatever they read elsewhere,'} finds it`, async () => {
      const askers = ofOrganisation ? outside() : everybody()
      const got = new Map<string, Answer>()
      for (const asker of askers) got.set(asker.who, await askAs(asker, shows()))
      await without(async () => {
        for (const asker of askers) {
          const here = got.get(asker.who)!
          expect([asker.who, traces(unshared(here).said)]).toEqual([asker.who, []])
          expect({ who: asker.who, ...unshared(here) }).toEqual({ who: asker.who, ...unshared(await askAs(asker, shows())) })
        }
      })
    })
  }

  for (const [what, { ask }] of Object.entries(ELSEWHERE)) {
    // of the organisation and not of this project: who has a role on the other project reads it there, and the log names a file to the Owner and the Admins, who may open it
    const ofOrganisation = what.includes('stored object') || what === 'the audit log' || what.startsWith("the organisation's")
    test(`${what}: names it to nobody${ofOrganisation ? ' without a role there' : ''}`, async () => {
      const ids = Object.values(secret).map((t) => t.id)
      for (const asker of ofOrganisation ? outside() : everybody()) {
        const got = await askAs(asker, ask())
        expect([asker.who, got.status, traces(got.said, ids), Number(got.status) < 500]).toEqual([asker.who, got.status, [], true])
        if (what.includes('stored object')) expect(got.status).toBe(asker.token ? 401 : 404)
      }
    })
  }

  // an agent reads by its id what its person may read, in whichever project it is; what it finds and lists is this project's
  for (const [name, entry] of named(TOOLS, 'about')) {
    const { about, ask } = entry as About<Args>
    test(`${name}: an agent is told nothing of it by its id, for who has no role there`, async () => {
      const target = secret[about]
      const nowhere = { id: crypto.randomUUID(), externalId: 'nowhere' }
      const before = await kept()
      for (const { who, person } of strangers().filter((s) => s.person !== P.owner)) {
        const got = await callTool(person, name, ask(target))
        const unknown = await callTool(person, name, ask(nowhere))
        expect({ who, ...got, said: got.said.replaceAll(target.id, nowhere.id) }).toEqual({ who, ...unknown })
        expect([who, got.status === 'ok']).toEqual([who, false])
      }
      expect(await kept()).toBe(before)
    })
  }

  for (const [name, entry] of [...named(TOOLS, 'shows'), ...named(TOOLS, 'rests')]) {
    const args = () => ('shows' in entry ? entry.shows() : (entry as Rests<Args>).rests())
    test(`${name}: an agent of this project does not find it, whoever asks`, async () => {
      for (const { who, person } of [...strangers(), { who: 'who reads it in the other project', person: P.editor }]) {
        const got = await callTool(person, name, args())
        expect([who, got.status, traces(got.said)]).toEqual([who, 'ok', []])
      }
    })
  }
})
