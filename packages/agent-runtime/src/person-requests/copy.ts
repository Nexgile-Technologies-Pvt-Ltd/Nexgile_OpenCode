/**
 * What a person has a right to see or to take along (GRD-2, docs/agents/requests-of-people.md): everything that was found of them, one JSON object on each
 * line. What somebody has called the data of another person is left out, and so is a key or a password. Whoever answers reads it before it goes out: a case
 * can hold something of others, too.
 */
import type { JsonObject } from '../contracts/index.ts'
import { openMessage } from '../event-addresses/index.ts'
import { canonicalJson } from '../ledger/key.ts'
import { addAreaEvent, exportCase } from '../record/index.ts'
import { type AreaActor, type FindKey, getEventMessage, getPersonRequest, getStartLineText, listFinds, readChannelPerson, readDocumentTexts, readKeptText, readMemoryTexts, readProposalText } from '../store/index.ts'
import type { Asker } from '../knowledge-bases/index.ts'
import { openLine, openListKey } from '../start-lists/index.ts'
import { openAbout, type RequestDeskOptions, RequestRefused } from './desk.ts'
import { type About, isLookedFor } from './kinds.ts'

const PAGE = 100

/** Writes one line after the other. Gives how many things there were, and how many this one may not see: whoever looks after their knowledge base can. */
export async function copyRequest(
  { store, clock, keys, rightsAt }: Pick<RequestDeskOptions, 'store' | 'clock' | 'keys'> & { rightsAt(areaId: string, asker: Asker, all: readonly About[]): Promise<{ may(about: About): boolean }> },
  areaId: string, number: number, asker: Asker, actor: AreaActor, write: (line: string) => Promise<void> | void,
): Promise<{ things: number; notYours: number }> {
  const row = await store.inArea(areaId, (tx) => getPersonRequest(tx, number), 'person_requests.copy')
  if (!row) throw new RequestRefused('not_there', 'There is no such request in this area.')
  if (!isLookedFor(row.what)) throw new RequestRefused('not_for_this', 'For this kind of request nothing is looked for.')
  if (row.state === 'over') throw new RequestRefused('over', 'This request is over, and what was found for it is gone.')
  if (!row.provenAt) throw new RequestRefused('not_proven', 'Say first how you know that it is this person who asks.')
  const line = (value: JsonObject): Promise<void> | void => write(`${canonicalJson(value)}\n`)
  await line({ kind: 'request', area: areaId, number, what: row.what, laws: row.laws, came: row.cameOn, madeAt: clock.now().toISOString() })
  let [things, notYours] = [0, 0]
  for (let after: FindKey | null = null; ; ) {
    const page = await store.inArea(areaId, (tx) => listFinds(tx, number, { after, limit: PAGE }), 'person_requests.copy')
    const opened = page.map((find) => ({ find, about: openAbout(keys, areaId, number, find) }))
    const { may } = await rightsAt(areaId, asker, opened.map(({ about }) => about))
    for (const { find: { id, state }, about } of opened) {
      if (state === 'not_them' || state === 'gone') continue
      if (!may(about)) {
        notYours++
        continue
      }
      things++
      switch (about.in) {
        case 'case':
          await exportCase({ store, keys }, { areaId, caseId: id }, write)
          break
        case 'memory':
          await line({ kind: 'memory', package: about.package, agent: about.agent, texts: (await store.inArea(areaId, (tx) => readMemoryTexts(tx, about.memory, about.entry), 'person_requests.copy')).map(({ text, at }) => ({ text, at: at.toISOString() })) })
          break
        case 'proposal':
          await line({ kind: 'proposed-memory', package: about.package, agent: about.agent, text: await store.inArea(areaId, (tx) => readProposalText(tx, id.slice('proposal:'.length)), 'person_requests.copy') })
          break
        case 'kept':
          await line({ kind: 'kept-value', package: about.package, workflow: about.workflow, name: about.name, value: await store.inArea(areaId, (tx) => readKeptText(tx, id), 'person_requests.copy') })
          break
        case 'entry':
          await line({ kind: 'entry-of-a-list', package: about.package, workflow: about.workflow, name: about.name, entry: about.entry })
          break
        case 'document':
          await line({ kind: 'document', knowledgeBase: about.baseTitle, name: about.name, title: about.title, parts: (await store.inArea(areaId, (tx) => readDocumentTexts(tx, about.base, about.name), 'person_requests.copy')).map(({ place, text }) => ({ place, text })) })
          break
        case 'question':
          await line({ kind: 'question', knowledgeBase: about.baseTitle, text: about.question, marked: about.marked })
          break
        case 'channel': {
          const who = await store.inArea(areaId, (tx) => readChannelPerson(tx, id), 'person_requests.copy')
          await line({ kind: 'channel', channel: about.kind, name: about.name, account: who?.outsideId ?? null, firstAt: who?.firstAt.toISOString() ?? null, lastAt: who?.lastAt.toISOString() ?? null })
          break
        }
        case 'message': {
          // its time may be over meanwhile
          const message = await store.inArea(areaId, (tx) => getEventMessage(tx, id), 'person_requests.copy')
          const { headers = {}, body = null, text = null } = message ? openMessage(keys, areaId, message) : {}
          await line({ kind: 'message', address: about.address, at: about.at, headers, body, text })
          break
        }
        case 'line': {
          // it can have begun meanwhile: then its case is found, too
          const text = await store.inArea(areaId, (tx) => getStartLineText(tx, about), 'person_requests.copy')
          const input = text?.input && text.key ? openLine(openListKey(keys, areaId, about.list, text.key), areaId, about.list, about.line, text.input) : null
          await line({ kind: 'line-of-a-start-list', package: about.package, workflow: about.workflow, list: about.name, line: about.line, at: about.at, input, text: text?.says ?? null })
          break
        }
      }
    }
    if (page.length < PAGE) break
    after = page.at(-1)!
  }
  await line({ kind: 'end', things, notYours })
  await store.inArea(areaId, (tx) => addAreaEvent(tx, clock, { type: 'request.copied', v: 1, actor, details: { request: number, things, ...(notYours > 0 && { left: notYours }) } }), 'person_requests.copied')
  return { things, notYours }
}
