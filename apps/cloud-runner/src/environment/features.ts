/**
 * The features of the open format of Dev Containers in the build of an environment (MCH-5, @nexgile/shared/environments/features):
 * each is fetched, with those that it needs, before the first step, and becomes a step that installs it. Both run like
 * every command of the build, in its sandbox, with programs of the image: infra/runner/system/feature.sh and system.sh.
 */
import { join } from 'node:path'
import { ENVIRONMENT_LIMITS, featureName, orderFeatures, readFetchedFeature, sameFeature, type EnvironmentFeature, type FetchedFeature } from '@nexgile/shared/environments'
import { SYSTEM_PROGRAM } from '../system/packages.ts'

/** In the image. */
export const FEATURE_PROGRAM = '/opt/nexgile/libexec/feature'
/** Below the workspace's own system folders; `system feature` deletes what it installed. */
export const FEATURES_FOLDER = 'system/var/.nexgile/features'
export const FEATURE_MINUTES = 30

/** A feature that is still to be fetched. `from`: where a repository's own one is. */
export interface WantedFeature {
  feature: EnvironmentFeature
  from?: string
}

export interface FetchFeatures {
  dataDir: string
  /** The described folder, for what a feature says with `${containerWorkspaceFolder}`. */
  path: string
  /** `overrideFeatureInstallOrder`. */
  first: readonly string[]
  /** Whether the workspace has what it would install. */
  hasIt: (feature: EnvironmentFeature) => boolean
  /** Runs a program of the image; the answer is all that it printed. */
  run: (argv: string[]) => Promise<{ exitCode: number | null; output: string }>
  say: (text: string) => void
}

/** `offline`: an address did not answer, so another try later may help. */
export class FeatureError extends Error {
  constructor(message: string, readonly offline = false) {
    super(message)
  }
}

/** What `feature.sh` ends with when an address did not answer. */
const OFFLINE = 3

/** Fetches them and what they need, in the order in which they are installed. */
export async function fetchFeatures(wanted: readonly WantedFeature[], o: FetchFeatures): Promise<FetchedFeature[]> {
  const fetched: FetchedFeature[] = []
  const left = [...wanted]
  const asked = new Set<string>()
  for (let next = left.shift(); next; next = left.shift()) {
    const { feature, from } = next
    if (o.hasIt(feature)) continue
    // The same one, asked for by several
    const key = JSON.stringify([feature.id, from, Object.entries(feature.options).sort()])
    if (asked.has(key)) continue
    asked.add(key)
    if (asked.size > ENVIRONMENT_LIMITS.features) throw new FeatureError(`The features need more than ${ENVIRONMENT_LIMITS.features} features together.`)
    const folder = join(o.dataDir, FEATURES_FOLDER, String(asked.size))
    const address = feature.digest ? `${feature.id.replace(/@sha256:.*$/, '')}@${feature.digest}` : feature.id
    const { exitCode, output } = await o.run([FEATURE_PROGRAM, from ? './' : address, folder, ...(from ? [from] : [])])
    const last = output.trim().split('\n').at(-1) ?? ''
    if (exitCode !== 0) throw new FeatureError(`The feature ${feature.id} could not be fetched${last ? `: ${last.replace(`${address}: `, '').replace(/^\.\/: /, '')}` : '.'}`, exitCode === OFFLINE)
    const found = readAnswer(last)
    if (!found) throw new FeatureError(`The feature ${feature.id} could not be read.`)
    const read = readFetchedFeature(feature, found.feature, { digest: found.digest, folder, path: o.path })
    if (typeof read === 'string') throw new FeatureError(read)
    if (fetched.some((f) => sameFeature(f, read))) {
      await o.run(['rm', '-rf', '--', folder])
      continue
    }
    o.say(`Fetched the feature ${feature.id} (${found.digest.slice(0, 19)})`)
    fetched.push(read)
    left.push(...read.needs.map((need) => ({ feature: need })))
  }
  const order = orderFeatures(fetched, o.first)
  if (typeof order === 'string') throw new FeatureError(order)
  return order
}

function readAnswer(line: string): { digest: string; feature: unknown } | null {
  try {
    const data = JSON.parse(line) as { digest?: unknown; feature?: unknown }
    return typeof data?.digest === 'string' ? { digest: data.digest, feature: data.feature } : null
  } catch {
    return null
  }
}

/** The command that installs it. */
export const installCommand = (f: FetchedFeature): string[] => [SYSTEM_PROGRAM, 'feature', f.folder, ...Object.entries(f.options).map(([name, value]) => `${name}=${value}`)]

/** What the log says of it: people know the options by their values, not the program. */
export const installWords = (f: FetchedFeature): string => {
  const options = Object.entries(f.options).filter(([, value]) => value !== '').map(([name, value]) => `${name}=${value}`)
  return `${featureName(f.id)}${options.length > 0 ? ` with ${options.join(', ')}` : ''}`
}
