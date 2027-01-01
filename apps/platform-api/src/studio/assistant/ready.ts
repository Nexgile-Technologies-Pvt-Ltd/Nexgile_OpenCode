/**
 * What Studio's assistant knows of systems that a project does not have yet (CNX-3, CNX-12; docs/agents/ready-connections.md): it looks in the
 * catalogue, reads what a system does as the file that it would be, and shows the person what could do a sentence of theirs. The person
 * chooses. Nothing here connects anything: an administrator does that in the Console.
 */
import { ALL_FACTS } from '@nexgile/agent-connectors/all'
import { SUMMARIES, type AppSummary } from '@nexgile/agent-connectors/catalogue'
import { CatalogueSearch } from '@nexgile/agent-connectors/search'
import { entryFromApp, newestOf, startFromApp } from '@nexgile/agent-spec/apps'
import { bytesOfDraft, lookAt } from '@nexgile/agent-spec/files'
import { filePath } from '@nexgile/agent-spec/schema'
import type { StudioFit, StudioNeed } from '@nexgile/platform-client'
import type { SpecsMcpToolInput, SpecsMcpToolOutput } from '@nexgile/platform-client/mcp-tools'
import { currentMap } from '../ontology/catch-up.ts'
import { readEntries } from '../ontology/store.ts'
import { earliestToday } from '../ontology/view.ts'
import { openProject } from '../projects/service.ts'
import { saysOf } from '../releases/unit-says.ts'
import { mayConnect } from '../units/rules-store.ts'
import { bringUpToDate, textsOf } from './draft.ts'
import { layOver } from './propose.ts'
import { findMessage, lockChat, storeProposals } from './store.ts'
import { ENDED, fenced, inTurn, list, plural, ToolRefusal, type Said, type StudioTurnRef, type ToolsEnv } from './tools.ts'

const search = new CatalogueSearch(SUMMARIES)
/** Names in one answer: what fits stands first. More than one system does most things, and the person chooses the system. */
const FOUND = 16
/** A longer file of connections is not read here. */
const CONNECTIONS_CHARS = 200_000
/** Entries of a list, when the model does not write a number of its own. */
const USUAL_LIMIT = 100
const CONNECTIONS = filePath('connections')

/** Something that a system of the catalogue does: `todoist/make-task`. */
interface Ready {
  app: AppSummary
  as: 'read' | 'action' | 'start'
  id: string
  title: string
  about?: string
}
function readyOf(name: string): Ready | null {
  const [system, id] = name.split('/')
  const app = SUMMARIES.find((one) => one.id === system)
  const action = app?.actions.find((one) => one.id === id)
  const one = action ?? app?.starts.find((start) => start.id === id)
  return app && one ? { app, as: !action ? 'start' : action.changes ? 'action' : 'read', id: one.id, title: one.title.en, ...(action?.about && { about: action.about.en }) } : null
}
const namesOf = ({ id, actions, starts }: AppSummary): string[] => [...actions, ...starts].map((one) => `${id}/${one.id}`)

interface Connections {
  /** By the name of a system: the connections of the project, with the draft over it, that lead there. */
  to: ReadonlyMap<string, string[]>
  /** Whether the rules of the organisation and of the units above the project allow the system (docs/agents/units.md#rules-from-above). */
  may: (app: string) => boolean
}
async function connectionsNow(env: ToolsEnv, turn: StudioTurnRef, name: string): Promise<Connections> {
  const { text, holds } = await inTurn(env, turn, name, async (tx) => {
    await lockChat(tx, turn.chatId)
    const project = await openProject(tx, turn.projectId)
    const { draft } = await bringUpToDate(tx, project, turn.chatId, new Date(env.now()))
    const { holds } = await saysOf(env, tx, project)
    return { holds, text: new Map(layOver(await textsOf(tx, project.id, project.version, [CONNECTIONS]), draft.files)).get(CONNECTIONS) }
  })
  const to = new Map<string, string[]>()
  const found: Connections = { to, may: (app) => mayConnect(holds, app) }
  if (text === undefined || text.length > CONNECTIONS_CHARS) return found
  const { connections } = (lookAt(new Map([[CONNECTIONS, new TextEncoder().encode(text)]]), CONNECTIONS)?.value ?? {}) as { connections?: unknown }
  if (typeof connections !== 'object' || connections === null) return found
  for (const [id, one] of Object.entries(connections as Record<string, { kind?: unknown; app?: unknown } | null>)) {
    if (one?.kind === 'app' && typeof one.app === 'string') to.set(one.app, [...(to.get(one.app) ?? []), id])
  }
  return found
}

function doesWhat({ app, as, id }: Ready): string {
  if (as === 'start') return 'starts a workflow'
  if (as === 'read') return 'only reads'
  const undo = newestOf(ALL_FACTS[app.id]!.actions, id)!.undo
  return undo === null ? 'changes something, and nothing takes it back' : `changes something, and ${app.id}/${undo} takes it back`
}
function lineOf(ready: Ready, connections: Connections): string {
  const { app, id, title, about } = ready
  const names = connections.to.get(app.id) ?? []
  const reached = !connections.may(app.id) ? 'a rule of the organisation does not allow this system here, so do not propose it' : names.length === 0 ? 'the project has no connection to it yet' : `the project reaches it through the connection ${names.join(' or ')}`
  return `${app.id}/${id}: ${title}, in ${app.name} (${doesWhat(ready)}; ${reached})${about ? `. ${about}` : ''}`
}

const NOTHING =
  'Nothing in the ready connections does this. Look once more with other words. When there is still nothing, say so with propose_systems, with an empty list for that sentence: the card names the other ways, such as the file of a service of their own.'

export async function readReadyConnections(env: ToolsEnv, turn: StudioTurnRef, { find, entries }: SpecsMcpToolInput<'read_ready_connections'>): Promise<Said<SpecsMcpToolOutput<'read_ready_connections'>>> {
  const connections = await connectionsNow(env, turn, 'read_ready_connections')
  if (entries) {
    // by every clock, so that the person can try the workflow at once, wherever they and it are
    const day = earliestToday(env.now())
    const asked = [...new Set(entries)].map((name) => ({ name, ready: readyOf(name) }))
    const shown = asked.filter(({ ready }) => ready).map(({ name }) => name)
    return {
      result: { total: shown.length, shown },
      text: asked.map(({ name, ready }) => (ready ? inFull(ready, connections, day) : `${name}: no system does this. Take a name that this tool gave you with "find".`)).join('\n\n'),
    }
  }
  const hits = search.find(find!, { most: FOUND * 2, connected: connections.to })
  const fits = hits.flatMap(({ app, id }) => (id !== null ? [`${app}/${id}`] : []))
  // who looks for a system by its name wants to know all that it does, and what fits the rest of the sentence stands first there too
  const system = hits[0]?.id === null ? namesOf(SUMMARIES.find((one) => one.id === hits[0]!.app)!) : []
  const names = [...new Set([...fits.filter((name) => system.includes(name)), ...system, ...fits])]
  const shown = names.slice(0, FOUND)
  const text = [
    `What fits, the best one first:\n${list(shown.map((name) => lineOf(readyOf(name)!, connections)))}`,
    ...(names.length > shown.length ? [`${names.length - shown.length} more fit less well. Say more exactly what has to be done.`] : []),
  ]
  return { result: { total: names.length, shown }, text: shown.length === 0 ? NOTHING : text.join('\n\n') }
}

/** One of them as the file that it would be, and what a person still has to decide. */
function inFull(ready: Ready, connections: Connections, day: string): string {
  const { app, as, id, title } = ready
  const facts = ALL_FACTS[app.id]!
  const [connection = app.id] = connections.to.get(app.id) ?? []
  const missing = connections.to.has(app.id)
    ? []
    : [`Add this to "connections" in ${CONNECTIONS}: ${connection}: { title: ${JSON.stringify(app.name)}, kind: app, app: ${app.id}, access: ${facts.access.includes('itself') ? 'itself' : 'person'} }.${facts.access.length > 1 ? ' With "access: person" each person uses an account of their own.' : ''}`]
  const last = [...missing, 'An administrator connects the account in the Console, so never say that it is connected.']
  if (as === 'start') {
    return [
      `${lineOf(ready, connections)}.`,
      fenced('An entry of "triggers" of a workflow, as it would be', JSON.stringify(startFromApp(facts, id, { id, connection }))),
      `It gives these fields of what happened: ${Object.keys(newestOf(facts.starts, id)!.output.properties).join(', ')}. The input of the workflow takes them.`,
      ...last,
    ].join('\n')
  }
  const action = newestOf(facts.actions, id)!
  const { part, value } = entryFromApp(facts, app.id, id, { connection, title, day, ...(action.isList && { limit: USUAL_LIMIT }) })!
  const file = filePath(part, id)
  return [
    `${lineOf(ready, connections)}.`,
    fenced(`${file}, as it would be`, new TextDecoder().decode(bytesOfDraft(file, { id, ...(value as Record<string, unknown>) }))),
    'Give it an id and a title of the work, and leave out the fields of "input" and "output" that the work does not need.',
    as === 'read'
      ? 'Its owner is missing, and a policy has to allow it to the agent that uses it.'
      : 'Decisions are missing in it: its owner, the object, the key, the check, the limit and the approval. Ask the person for the limit and the approval, or take the careful answer and say which one you took.',
    ...(action.undo ? [`Take in ${app.id}/${action.undo} too when it shall be possible to take this back, and name it in "undo" with "effect: reversible". Without it, write "effect: final" and "undo: null".`] : []),
    ...last,
  ].join('\n')
}

/** Keeps the card with what could do the sentences of the person. A second call replaces the card. */
export async function proposeSystems(env: ToolsEnv, turn: StudioTurnRef, { needs }: SpecsMcpToolInput<'propose_systems'>): Promise<Said<SpecsMcpToolOutput<'propose_systems'>>> {
  const fits = await inTurn(env, turn, 'propose_systems', async (tx) => {
    await lockChat(tx, turn.chatId)
    if ((await findMessage(tx, turn.messageId))?.status !== 'streaming') throw new ToolRefusal('forbidden', ENDED)
    const project = await openProject(tx, turn.projectId)
    await currentMap(tx, project)
    const keys = needs.flatMap((need) => need.fits).flatMap((name) => {
      const [kind, id] = name.split('/') as [string, string]
      return kind === 'read' || kind === 'action' ? [{ kind, id } as const] : []
    })
    const known = new Map<string, StudioFit>()
    for (const { entry, removed } of keys.length > 0 ? await readEntries(tx, project.id, keys) : []) {
      const name = `${entry.kind}/${entry.content.id}`
      if (!removed) known.set(name, { kind: 'entry', entry: name, title: String(entry.content.title || entry.content.id).slice(0, 500) })
    }
    const fitOf = (name: string): StudioFit | undefined => {
      const ready = readyOf(name)
      return known.get(name) ?? (ready ? { kind: 'ready', app: ready.app.id, does: ready.as === 'start' ? 'start' : 'action', id: ready.id, name: ready.app.name, title: ready.title } : undefined)
    }
    const unknown = [...new Set(needs.flatMap((need) => need.fits))].filter((name) => !fitOf(name))
    if (unknown.length > 0) throw new ToolRefusal('invalid_input', `Neither the ready connections nor the business map have ${unknown.join(', ')}. Take names that read_ready_connections or read_business_map gave you.`)
    const { holds } = await saysOf(env, tx, project)
    const refused = [...new Set(needs.flatMap((need) => need.fits).map(fitOf).flatMap((fit) => (fit?.kind === 'ready' && !mayConnect(holds, fit.app) ? [fit.name] : [])))]
    if (refused.length > 0) throw new ToolRefusal('invalid_input', `A rule of the organisation does not allow ${refused.join(', ')} in this project. Leave it out, say so to the person, and take something else that fits, or an empty list.`)
    const card: StudioNeed[] = needs.map(({ sentence, fits }) => ({ sentence, fits: [...new Set(fits)].map((name) => fitOf(name)!) }))
    await storeProposals(tx, turn.messageId, card)
    return card.reduce((sum, need) => sum + need.fits.length, 0)
  })
  return {
    result: { needs: needs.length, fits },
    text: `The person sees a card under your answer, with ${fits === 0 ? 'the words that nothing fits yet, and the other ways' : `${plural(fits, 'proposal')} for ${plural(needs.length, 'sentence')} of theirs`}. Do not repeat it in words. What they choose comes as their next message.`,
  }
}
