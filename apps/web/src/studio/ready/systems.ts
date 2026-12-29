/** What a form knows about the ready connections (CNX-3) and about other projects (FLW-5), and what follows from a choice in it. */
import { useMemo } from 'react'
import { SUMMARIES } from '@nexgile/agent-connectors/catalogue'
import { appOf, newestOf, type AppFacts, type KnownSystems } from '@nexgile/agent-spec/apps'
import { lookAt, type PackageFiles } from '@nexgile/agent-spec/files'
import { filePath, QUESTION_INPUT, QUESTION_OUTPUT, type Json, type PartName, type StepPath } from '@nexgile/agent-spec/schema'
import { choose, type Fields } from '../others/others'
import { useApps } from '../project/apps'

const ALL: NonNullable<KnownSystems['all']> = SUMMARIES.map(({ id, name, short }) => ({ name: id, title: name, about: short.en }))
const NONE = {}

/**
 * Nothing where the ready connections are switched off and no other project is known. A system that is still on its way takes any text until it is
 * there. `packages`: the other projects whose flows and agents this one may use.
 */
export function useSystems(files: PackageFiles, hasConnections: boolean, packages: KnownSystems['packages'] = undefined): KnownSystems | undefined {
  const apps = useApps(files)
  const others = packages && packages.length > 0 ? packages : undefined
  return useMemo(() => (hasConnections || others ? { apps: apps ?? NONE, ...(hasConnections && { all: ALL }), ...(others && { packages: others }) } : undefined), [hasConnections, apps, others])
}

const isFields = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const inside = (value: unknown, name: string | number): unknown => (Array.isArray(value) ? value[Number(name)] : isFields(value) && Object.hasOwn(value, name) ? value[name] : undefined)

/** What a helper of another project is, beside its name: the releases, what it wants and gives. Null: the field is about something else. */
function followsOfOther(files: PackageFiles, systems: KnownSystems | undefined, { part, file }: { part: PartName; file: string }, path: StepPath, value: Json | undefined): { path: StepPath; value?: Json }[] | null {
  const field = String(path.at(-1))
  const place = path.slice(0, -1)
  if (part !== 'agents' || place.length !== 3 || place[0] !== 'team' || place[1] !== 'helpers' || !['package', 'agent', 'release'].includes(field)) return null
  const now = place.reduce<unknown>(inside, lookAt(files, file)?.value)
  if (!isFields(now) || (field !== 'package' && typeof now.package !== 'string')) return null
  const name = field === 'package' ? value : now.package
  const other = systems?.packages?.find((one) => one.name === name)
  // A project that nobody knows here stays as it was written
  if (typeof name === 'string' && name !== '' && !other) return []
  const fields = choose('agent', now as Fields, other, { ...(field === 'agent' && typeof value === 'string' && { id: value }), ...(field === 'release' && typeof value === 'string' && { release: value }) })
  return Object.entries(fields).flatMap(([one, next]) => (one === field || (next === undefined && now[one] === undefined) ? [] : [{ path: [...place, one], ...(next !== undefined && { value: next }) }]))
}

/**
 * What is set together with a field, because nobody has to decide it: the newest version of what the person chose, how the key of an action is sent,
 * and what a question about tables gets and gives.
 */
export function followsOf(files: PackageFiles, systems: KnownSystems | undefined, { part, file }: { part: PartName; file: string }, path: StepPath, value: Json | undefined): { path: StepPath; value?: Json }[] {
  const others = followsOfOther(files, systems, { part, file }, path, value)
  if (others) return others
  // what a question gets and gives is the same in every package
  if (part === 'reads' && path.join('.') === 'call' && isFields(value) && 'question' in value) return [{ path: ['input'], value: QUESTION_INPUT }, { path: ['output'], value: QUESTION_OUTPUT }]
  if (!systems || typeof value !== 'string' || value === '') return []
  const now = lookAt(files, file)?.value
  const connections = inside(lookAt(files, filePath('connections'))?.value, 'connections')
  const kindOf = (name: unknown) => (typeof name === 'string' ? inside(inside(connections, name), 'kind') : undefined)
  const system = (name: unknown): AppFacts | undefined => {
    const app = kindOf(name) === 'app' ? inside(inside(connections, name as string), 'app') : undefined
    return typeof app === 'string' ? appOf(systems.apps, app) : undefined
  }
  const isCalled = part === 'reads' || part === 'actions'
  const where = path.join('.')
  if (isCalled && where === 'call.action') {
    const version = newestOf(system(inside(now, 'connection'))?.actions ?? {}, value)?.version
    return version === undefined ? [] : [{ path: ['call', 'version'], value: version }]
  }
  if (isCalled && where === 'connection' && kindOf(value) === 'app') {
    return [
      ...(inside(now, 'call') === undefined ? [{ path: ['call'], value: { action: '' } }] : []),
      ...(part === 'actions' && inside(now, 'key_sent_as') === undefined ? [{ path: ['key_sent_as'], value: 'connection' }] : []),
    ]
  }
  if (part === 'workflows' && path.length === 3 && path[0] === 'triggers' && path[2] === 'start') {
    const trigger = inside(inside(now, 'triggers'), path[1]!)
    const version = newestOf(system(inside(trigger, 'connection'))?.starts ?? {}, value)?.version
    return version === undefined ? [] : [{ path: [...path.slice(0, 2), 'version'], value: version }]
  }
  return []
}
