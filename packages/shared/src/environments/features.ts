/**
 * Features of the open format (https://containers.dev/implementors/features/, read on 31 December 2026): parts that
 * install one program each. What stands here is the pure half: which are there already, what `install.sh` is told, and
 * their order. The cloud runner fetches them (infra/runner/system/feature.sh) and runs them with the rights of `sudo`.
 *
 * Browser-safe: no Node imports.
 */
import { featureInImage } from './image.ts'
import { featureOptions, isFeatureAddress, readFeature } from './read.ts'
import type { EnvironmentFeature, ReadEnvironment } from './types.ts'

/** A feature that was fetched. */
export interface FetchedFeature {
  /** As the description, or the feature that needs it, names it. */
  id: string
  /** Without its version, and what it was called before: what `installsAfter` and `overrideFeatureInstallOrder` name. */
  names: string[]
  digest: string
  /** What `install.sh` gets, by the names of the format. */
  options: Record<string, string>
  needs: EnvironmentFeature[]
  after: string[]
  read: ReadEnvironment
  /** Where its files are on the machine. */
  folder: string
}

type Json = Record<string, unknown>
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)

export const featureName = (id: string): string => id.replace(/@sha256:[0-9a-f]+$/, '').replace(/:[^:/]+$/, '').toLowerCase()

/** `optimize-for` → `OPTIMIZE_FOR`, as the format says. */
const optionVariable = (name: string) => name.replace(/[^\w]/g, '_').replace(/^[\d_]+/g, '_').toUpperCase()

const texts = (v: unknown): string[] => (Array.isArray(v) ? v : []).filter((x): x is string => typeof x === 'string')

/** Reads `devcontainer-feature.json`. A string says why it cannot be used. `path`: the described folder. */
export function readFetchedFeature(wanted: EnvironmentFeature, data: unknown, at: { digest: string; folder: string; path: string }): FetchedFeature | string {
  if (!isObject(data) || typeof data.id !== 'string') return `The feature ${wanted.id} does not say what it is.`
  const options: Record<string, string> = {}
  for (const [name, o] of isObject(data.options) ? Object.entries(data.options) : []) {
    if (isObject(o) && (typeof o.default === 'string' || typeof o.default === 'boolean')) options[optionVariable(name)] = String(o.default)
  }
  for (const [name, v] of Object.entries(wanted.options)) options[optionVariable(name)] = String(v)
  const needs = Object.entries(isObject(data.dependsOn) ? data.dependsOn : {}).map(([id, v]) => ({ id, options: featureOptions(v) }))
  const odd = needs.find((n) => !isFeatureAddress(n.id))
  if (odd) return `The feature ${wanted.id} needs "${odd.id.slice(0, 100)}", which is not the address of a feature.`
  const read = readFeature(wanted.id, data, at.path)
  if (read.problems[0]) return `${read.problems[0].file}: ${read.problems[0].message}`
  const name = featureName(wanted.id)
  const names = [name, ...texts(data.legacyIds).map((id) => name.replace(/[^/]*$/, id.toLowerCase()))]
  return { id: wanted.id, names, digest: at.digest, folder: at.folder, options, needs, read, after: texts(data.installsAfter).map(featureName) }
}

/** Two of the same files with the same settings are one. */
export const sameFeature = (a: FetchedFeature, b: FetchedFeature): boolean =>
  a.digest === b.digest && JSON.stringify(Object.entries(a.options).sort()) === JSON.stringify(Object.entries(b.options).sort())

/**
 * The order of the format: in rounds. A round takes the features whose needs, and whose wishes about others that are here
 * (`installsAfter`), are all installed; of these the ones that come first in `overrideFeatureInstallOrder`, else all, by
 * name. A string names what waits for each other.
 */
export function orderFeatures(features: readonly FetchedFeature[], first: readonly string[] = []): FetchedFeature[] | string {
  const order: FetchedFeature[] = []
  const wished = first.map(featureName)
  const rank = (f: FetchedFeature) => {
    const at = wished.findIndex((name) => f.names.includes(name))
    return at === -1 ? 0 : wished.length - at
  }
  let left = [...features]
  const isDone = (name: string) => !left.some((f) => f.names.includes(name))
  while (left.length > 0) {
    const free = left.filter((f) => [...f.needs.map((n) => featureName(n.id)), ...f.after].every((name) => f.names.includes(name) || isDone(name)))
    if (free.length === 0) return `The features ${left.map((f) => f.id).join(', ')} wait for each other.`
    const best = Math.max(...free.map(rank))
    const round = free.filter((f) => rank(f) === best).sort((a, b) => (a.names[0]! < b.names[0]! ? -1 : a.names[0]! > b.names[0]! ? 1 : 0))
    order.push(...round)
    left = left.filter((f) => !round.includes(f))
  }
  return order
}

const DOCKER = /^(?:ghcr\.io\/)?devcontainers\/features\/docker-(?:in-docker|outside-of-docker|from-docker)$/

/** Docker is a part of the workspace, which nothing can be installed beside. */
export const isDockerFeature = (id: string): boolean => DOCKER.test(featureName(id))

/** What a workspace has without the feature. */
export function hasFeature(feature: EnvironmentFeature, hasDocker: boolean): boolean {
  return feature.folder === undefined && (featureInImage(feature) || (hasDocker && isDockerFeature(feature.id)))
}
