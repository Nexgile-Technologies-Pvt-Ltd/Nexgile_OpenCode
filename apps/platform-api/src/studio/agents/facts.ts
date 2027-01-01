/**
 * What a list of agents is filtered by, out of the packages (BLD-3, docs/agents/agents-list.md): what begins each agent, what it answers, what it
 * can do, in which language it is written, and when its file came and changed. As in `service.ts`, nothing of it is stored apart.
 *
 * A version of a project never changes, so this process remembers what was found in one, and reads each file once by its digest. One answer does
 * not read longer than `readingMs`: the agents that are missing then come with the next one.
 */
import type { OrgTx } from '@nexgile/db'
import { STUDIO_AGENT_CAN, STUDIO_AGENT_STARTS, STUDIO_AGENTS_LIMITS as L, type StudioAgentCan, type StudioAgentFacts, type StudioAgentStart } from '@nexgile/platform-client'
import { packageReading } from '../reading/index.ts'
import { PART, type PartSays } from './parts.ts'
import { idOf, readAll, readingUntil, readInLots, type AgentFound } from './service.ts'
import { Remembered } from './remembered.ts'
import * as db from './store.ts'

/** What stands in the package. The versions that are at work are known without it. */
export interface FactsInPackage extends Pick<StudioAgentFacts, 'answer' | 'language'> {
  starts: ReadonlySet<StudioAgentStart>
  can: ReadonlySet<StudioAgentCan>
  madeAt: Date | null
  changedAt: Date | null
}

const inVersions = new Remembered<ReadonlyMap<string, FactsInPackage>>(2 * L.looked)
const inFiles = new Remembered<PartSays | null>(6 * L.looked)
/** For tests: as in a process that has just begun. */
export const forgetFacts = (): void => {
  inVersions.clear()
  inFiles.clear()
}

/** So many projects are looked up at once. */
const AT_ONCE = 250
const versionKey = ({ projectId, version }: { projectId: string; version: number }): string => `${projectId} ${version}`

/** The tools of an agent, as the paths of their files. */
const pathOf = ({ kind, id }: { kind: string; id: string }): string => `ontology/${kind}s/${id}.yaml`

/** What a workflow begins with, and what begins the workflows that begin it. */
function startsOf(workflows: ReadonlyMap<string, PartSays>): Map<string, Set<StudioAgentStart>> {
  const starts = new Map([...workflows].map(([id, { starts }]) => [id, new Set(starts)]))
  // a start goes on to what is called, until nothing new comes
  for (let isNew = true; isNew; ) {
    isNew = false
    for (const [id, { calls }] of workflows) {
      for (const called of calls) {
        const there = starts.get(called)
        if (!there) continue
        for (const start of starts.get(id)!) {
          if (there.has(start)) continue
          there.add(start)
          isNew = true
        }
      }
    }
  }
  return starts
}

type Agents = Awaited<ReturnType<typeof readAll>>

function factsOf(files: readonly db.PartInVersion[], says: Agents, parts: ReadonlyMap<string, PartSays | null>): ReadonlyMap<string, FactsInPackage> {
  const partAt = new Map(files.flatMap(({ path, sha256 }) => (parts.get(sha256) ? [[path, parts.get(sha256)!] as const] : [])))
  const workflows = new Map([...partAt].flatMap(([path, said]) => (path.startsWith('workflows/') ? [[path.slice('workflows/'.length, -'.yaml'.length), said] as const] : [])))
  const agents = files.filter(({ path }) => !PART.test(path))
  const facts = new Map(agents.map(({ path, sha256, madeAt, changedAt }) => {
    const said = says.get(sha256)
    return [idOf(path), {
      starts: new Set(said?.starts), can: new Set([...(said?.can ?? []), ...(said?.tools ?? []).flatMap((tool) => partAt.get(pathOf(tool))?.can ?? [])]),
      answer: said?.answer ?? [], language: said?.language ?? null, madeAt, changedAt,
    }]
  }))
  for (const { sha256 } of agents) for (const helper of says.get(sha256)?.helpers ?? []) facts.get(helper)?.starts.add('agent')
  const starts = startsOf(workflows)
  for (const [id, { agents: used }] of workflows) {
    for (const { id: agent, can } of used) {
      const one = facts.get(agent)
      for (const start of starts.get(id)!) one?.starts.add(start)
      for (const what of can) one?.can.add(what)
    }
  }
  return facts
}

/** What each of these files says, by its digest. One that is missing was not read before `until`. */
async function readParts(tx: OrgTx, files: readonly db.PartInVersion[], until: number): Promise<Map<string, PartSays | null>> {
  const said = new Map<string, PartSays | null>()
  const unread = new Map<string, db.PartInVersion>()
  for (const file of files) {
    if (said.has(file.sha256) || unread.has(file.sha256)) continue
    const known = inFiles.get(file.sha256)
    if (known === undefined) unread.set(file.sha256, file)
    else said.set(file.sha256, known)
  }
  await readInLots(tx, [...unread.values()], until, (texts) => packageReading().parts(texts), (sha256, one, isKnown) => {
    said.set(sha256, one)
    // one that took too long this time can be read the next time
    if (isKnown) inFiles.set(sha256, one)
  })
  return said
}

/**
 * By `<id of the project> <id of the agent>`. An agent that is missing was not read yet: ask again.
 */
export async function factsInPackages(tx: OrgTx, agents: readonly AgentFound[], until: number): Promise<Map<string, FactsInPackage>> {
  const versions = [...new Map(agents.map(({ from }) => [versionKey(from), from])).values()]
  const known = new Map(versions.flatMap((one) => {
    const facts = inVersions.get(versionKey(one))
    return facts ? [[versionKey(one), facts] as const] : []
  }))
  const unknown = versions.filter((one) => !known.has(versionKey(one)))
  for (let nth = 0; nth < unknown.length && (nth === 0 || performance.now() < until); nth += AT_ONCE) {
    const lot = unknown.slice(nth, nth + AT_ONCE)
    const files = await db.partsIn(tx, lot)
    const says = await readAll(tx, files.filter(({ path }) => !PART.test(path)), until)
    const tools = new Set([...says.values()].flatMap((said) => said?.tools.map(pathOf) ?? []))
    // a read that no agent has in its list does not have to be read
    const wanted = files.filter(({ path }) => PART.test(path) && (path.startsWith('workflows/') || tools.has(path)))
    const parts = await readParts(tx, wanted, until)
    const missing = new Set([...files.filter(({ path, sha256 }) => !PART.test(path) && !says.has(sha256)), ...wanted.filter(({ sha256 }) => !parts.has(sha256))].map(versionKey))
    const filesOf = Map.groupBy(files, versionKey)
    for (const one of lot) {
      const key = versionKey(one)
      if (missing.has(key)) continue
      const facts = factsOf(filesOf.get(key) ?? [], says, parts)
      known.set(key, facts)
      inVersions.set(key, facts)
    }
  }
  return new Map(agents.flatMap(({ item, from }) => {
    const facts = known.get(versionKey(from))?.get(item.id)
    return facts ? [[`${item.project.id} ${item.id}`, facts] as const] : []
  }))
}

/** With what only the Runtimes know: whether it can be reached in a chat program, and by people without an account. */
export const factsJson = ({ starts, can, answer, language }: FactsInPackage, { versions, newer }: Pick<AgentFound, 'versions' | 'newer'>, doors: ReadonlySet<string>): StudioAgentFacts => ({
  starts: STUDIO_AGENT_STARTS.filter((one) => starts.has(one) || (one === 'channel' && doors.has('channel'))),
  answer: [...answer], can: STUDIO_AGENT_CAN.filter((one) => can.has(one) || (one === 'public' && doors.has('public'))), language, versions, newer,
})
