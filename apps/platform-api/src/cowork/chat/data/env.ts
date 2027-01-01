/** USE-4 (#2468): what the bot of a chat program needs to count something in the sources of the organisation. There is no second way: it is Ask (company-map/ask), with the same rights, limits, record and audit log. */
import { wordsOfEntry } from '@nexgile/agent-ontology/sayings'
import type { OrgTx } from '@nexgile/db'
import { type DataNoteBody, MapWrongSay } from '@nexgile/platform-client'
import { memberAllows, type Standing } from '../../../authz/policy.ts'
import { askTheMap, type MapAsking } from '../../../company-map/ask/answer.ts'
import { isAskReady } from '../../../company-map/ask/offered.ts'
import { isReady } from '../../../company-map/ask/sources.ts'
import { askedById } from '../../../company-map/ask/store.ts'
import { countingEntries } from '../../../company-map/counting.ts'
import { pageAsker } from '../../../company-map/kept/ask.ts'
import { wrongEnv } from '../../../company-map/wrong/env.ts'
import { canSay, lookingFor, say } from '../../../company-map/wrong/view.ts'
import { dataEnv, isThere } from '../../../data-connections/env.ts'
import { keepNote, kindOf } from '../../../data-connections/notes-handlers.ts'
import { pageOfPages } from '../../../data-connections/pages.ts'
import * as sources from '../../../data-connections/store.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { ApiError } from '../../../http/errors.ts'

export interface Person {
  userId: string
  standing: Standing
}
export interface ChatData {
  /** Its switches are on: that of the company map, and that of the questions to databases. */
  isOn(orgId: string): boolean
  /** This person may ask, a source is open for them, and a model answers. */
  isReady(tx: OrgTx, person: Person): Promise<boolean>
  /** What the numbers of the organisation are called, and the answers that somebody kept. Or what its things, tables and words are called. As far as this person may see them. */
  namesFor(tx: OrgTx, person: Person, what: 'numbers' | 'things'): Promise<string[]>
  /** The sources that are open. `readers`: for each of them. */
  sourcesFor(tx: OrgTx, person: Person, readers?: readonly string[]): Promise<Array<{ id: string; name: string }>>
  ask(q: MapAsking): Promise<void>
  /** The words of a question, whoever asked it: for somebody who has read it where it was asked. */
  questionOf(tx: OrgTx, id: string): Promise<string | null>
  /** What somebody knows about a source, written down in their name. */
  addNote(tx: OrgTx, person: Person, note: { connectionId: string } & DataNoteBody): Promise<void>
  /** Whether this person can call an answer wrong that they have read in a chat (DRF-5). Its sources have to be open for them. */
  canCallWrong(tx: OrgTx, person: Person, questionId: string): Promise<boolean>
  /** They do: the agent looks why, as on every other page. `id`: the same twice is there once. Gives the number of what is looked at. */
  callWrong(tx: OrgTx, person: Person, wrong: { id: string; questionId: string; said: string; right: string | null; timeZone: string }): Promise<string>
}

const PAGES = 200
export function chatData(deps: AppDeps): ChatData {
  const env = dataEnv(deps)
  const wrong = wrongEnv(deps)
  const mayLook = ({ standing }: Person): boolean => memberAllows(standing, 'data.ask') && memberAllows(standing, 'company_map.read')
  const askerOf = ({ userId, standing }: Person) => ({ userId, manages: memberAllows(standing, 'data.manage') })
  return {
    isOn: (orgId) => env.isOn(orgId) && env.mapIsOn(orgId),
    isReady: (tx, person) => isAskReady(tx, deps, tx.orgId, person),
    async namesFor(tx, person, what) {
      const { entries } = await countingEntries(tx, { ...person, isPerson: true }, { now: deps.now(), kinds: what === 'numbers' ? ['number'] : ['thing', 'object', 'word'] })
      const pages = what === 'numbers' ? await pageOfPages(tx, { asker: await pageAsker(env, tx, askerOf(person)), limit: PAGES }) : []
      return [...entries.flatMap(({ content }) => wordsOfEntry(content)), ...pages.map(({ title }) => title)]
    },
    sourcesFor: async (tx, person, readers) => (await sources.connectionsFor(tx, readers ? { userId: person.userId, manages: false, readers } : askerOf(person))).filter(isReady).map(({ id, name }) => ({ id, name })),
    ask: (q) => askTheMap(deps, env, q),
    questionOf: async (tx, id) => (await askedById(tx, id))?.question ?? null,
    async addNote(tx, person, { connectionId, about, note }) {
      const connection = await sources.connectionFor(tx, connectionId, askerOf(person))
      if (!connection || !isThere(env, tx.orgId, connection)) throw new ApiError('not_found')
      const id = await keepNote(tx, connection, { about, note, person: askerOf(person), at: new Date(deps.now()) })
      await env.audit.record({
        action: 'data.note_added', orgId: tx.orgId, actor: { type: 'user', id: person.userId }, target: { type: 'data_connection', id: connection.id }, outcome: 'success',
        details: { connection: connection.name, note: id, about: kindOf(about), from_agent: false },
      }, tx)
    },
    canCallWrong: async (tx, person, questionId) => mayLook(person) && canSay(wrong, tx, await lookingFor(tx, { ...person, isPerson: true }), { kind: 'asked', id: questionId }, { isRead: true }),
    async callWrong(tx, person, { id, questionId, said, right, timeZone }) {
      if (!mayLook(person)) throw new ApiError('forbidden')
      const body = MapWrongSay.safeParse({ id, about: { kind: 'asked', id: questionId }, said, right: right === null ? null : { is: right, row: null }, timeZone })
      if (!body.success) throw new ApiError('validation_failed')
      return (await say(wrong, tx, await lookingFor(tx, { ...person, isPerson: true }), body.data, {}, { isRead: true })).wrongId
    },
  }
}
