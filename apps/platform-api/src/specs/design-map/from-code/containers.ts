/**
 * MAP-1: what the files that start a product say runs: the services of a compose file, the workloads of Kubernetes manifests, and
 * the lines of a Procfile, each with its image or folder, its command, and what it is told to reach. Pure; a file that does not
 * read (a Helm template) says nothing.
 */
import { folderOf, join, nameOf } from './manifests.ts'

export interface Container {
  name: string
  /** The folder its image is built from; null for an image that is taken as it is. */
  folder: string | null
  /** The last part of the image's name, without tag. */
  image: string | null
  command: string
  /** The names of others it waits for, or reaches at an address. */
  uses: string[]
  /** Which setting holds the address of which host: only the names of both, never the address. */
  reaches: Array<{ host: string; setting: string; isPublic: boolean }>
  /** Its settings, by name, as far as they are written there. */
  settings: Map<string, string>
  /** When a job starts, as cron says it. */
  schedule: string | null
  /** A workload that ends by itself. */
  isOnce: boolean
  file: string
}

/** A compose file by its plain name, or for a place the product runs in: not one for a test or a check. */
const COMPOSE = /^(docker-)?compose([.-](prod|production|staging|stage|dev|development|local|base|app|apps|services))?\.ya?ml$/i
export const isCompose = (path: string): boolean => COMPOSE.test(nameOf(path))
export const isProcfile = (path: string): boolean => nameOf(path) === 'Procfile'
/** Folders where manifests of workloads are kept; another YAML file is not opened. */
export const isManifestFolder = (path: string): boolean => /\.ya?ml$/.test(path) && /(^|\/)(k8s|kubernetes|kube|manifests?|deploy(ment)?s?|helm|charts?|kustomize|overlays|base|infra|infrastructure|openshift)(\/|$)/i.test(folderOf(path)) && !/(^|\/)(values|chart|kustomization)[\w.-]*\.ya?ml$/i.test(path)

const record = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
/** Characters of a command or a setting that are looked at. */
const SAID = 2000
const words = (v: unknown): string => (typeof v === 'string' ? v : list(v).filter((w) => typeof w === 'string').join(' ')).slice(0, SAID)
const imageOf = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? nameOf(v.slice(0, 500).replace(/\$\{[^}:]*:?-?([^}]*)\}/g, '$1').replace(/@.*$/, '')).replace(/:.*$/, '').toLowerCase() || null : null)

/** The whole hosts of the addresses in a setting. */
function wholeHostsIn(all: string): string[] {
  const value = all.slice(0, SAID)
  const hosts = [...value.matchAll(/\b[a-z][a-z0-9+.-]*:\/\/(?:[^@/\s]*@)?([a-z0-9._-]+)/gi)].map((m) => m[1]!)
  if (hosts.length === 0) for (const m of value.matchAll(/(?:^|,)([a-z][a-z0-9._-]*):\d{2,5}(?=$|,|\/)/gi)) hosts.push(m[1]!)
  return hosts
}
/** The hosts of the addresses in a setting: `http://payments:8080/v1` is `payments`; `kafka:9092` too, and `payments.shop.svc.cluster.local`. */
const hostsIn = (all: string): string[] => wholeHostsIn(all).map((h) => h.split('.')[0]!)
/** A host that others on the internet reach too: its first word is no name of a part. */
const isPublic = (host: string): boolean => host.includes('.') && !/\.(?:svc|local|internal|cluster|localdomain)(?:\.|$)/i.test(host)

const reachesOf = (settings: ReadonlyMap<string, string>): Container['reaches'] => [...settings].flatMap(([setting, value]) => wholeHostsIn(value).map((host) => ({ host: host.split('.')[0]!, setting, isPublic: isPublic(host) })))

const settingsOf = (environment: unknown): Map<string, string> =>
  Array.isArray(environment)
    ? new Map(environment.flatMap((e): Array<[string, string]> => (typeof e === 'string' ? [[e.split('=')[0]!, e.slice(e.indexOf('=') + 1)]] : typeof record(e).name === 'string' ? [[String(record(e).name), typeof record(e).value === 'string' ? String(record(e).value) : '']] : [])))
    : new Map(Object.entries(record(environment)).map(([k, v]) => [k, v === null ? '' : String(v)]))

function composeOf(path: string, source: string): Container[] {
  // `Bun.YAML` and not the package `yaml`: it knows merge keys (`<<: *common`), refuses a file that multiplies itself by aliases,
  // and takes a file of nothing but brackets in milliseconds where the package takes minutes
  const file = record(Bun.YAML.parse(source))
  const folder = folderOf(path)
  return Object.entries(record(file.services)).flatMap(([name, value]): Container[] => {
    const s = record(value)
    const build = typeof s.build === 'string' ? { context: s.build } : record(s.build)
    const context = typeof build.context === 'string' ? join(folder, build.context) : null
    // one context for all, and a file for each: the folder of the file is the part's
    const dockerfile = typeof build.dockerfile === 'string' && context !== null ? join(context, build.dockerfile) : null
    const settings = settingsOf(s.environment)
    const waits = Array.isArray(s.depends_on) ? s.depends_on.filter((d) => typeof d === 'string') : Object.keys(record(s.depends_on))
    const links = list(s.links).filter((l) => typeof l === 'string').map((l) => l.split(':')[0]!)
    return [
      {
        name,
        folder: context === null ? null : dockerfile !== null && folderOf(dockerfile) !== '' && !/(^|\/)(docker|dockerfiles|infra|deploy|build|\.docker)$/i.test(folderOf(dockerfile)) ? folderOf(dockerfile) : context,
        image: context === null ? imageOf(s.image) : null,
        command: `${words(s.entrypoint)} ${words(s.command)}`.trim(),
        uses: [...waits, ...links, ...[...settings.values()].flatMap(hostsIn)],
        reaches: reachesOf(settings),
        settings,
        schedule: null,
        isOnce: s.restart === 'no' && list(s.ports).length === 0 && /\b(run|exec)\b/.test(words(s.command)) && !/\b(start|serve|dev)\b/.test(words(s.command)),
        file: path,
      },
    ]
  })
}

const documentOf = (source: string): Record<string, unknown> => {
  try {
    return record(Bun.YAML.parse(source))
  } catch {
    return {}
  }
}

const WORKLOADS = new Set(['Deployment', 'StatefulSet', 'DaemonSet', 'CronJob', 'Job', 'Rollout', 'DeploymentConfig'])
function workloadsOf(path: string, source: string): Container[] {
  if (/\{\{/.test(source)) return []
  // each by itself: one that does not read says nothing of the others
  return source.split(/^---(?=\s|$)/m).flatMap((document): Container[] => {
    const w = documentOf(document)
    const name = record(w.metadata).name
    if (typeof w.kind !== 'string' || !WORKLOADS.has(w.kind) || typeof name !== 'string') return []
    // what a cluster brings itself, or an operator installed
    if (/^(kube-.*|.*-system|cert-manager|ingress(-nginx)?|monitoring|observability|logging|istio.*|linkerd|argocd|flux.*|olm|operators?)$/.test(String(record(w.metadata).namespace ?? ''))) return []
    const spec = record(w.spec)
    const pod = record(record(record(w.kind === 'CronJob' ? record(record(spec.jobTemplate).spec) : spec).template).spec)
    const containers = list(pod.containers).map(record)
    const main = containers.find((c) => c.name === name) ?? containers[0]
    if (!main) return []
    const settings = settingsOf(main.env)
    return [
      {
        name,
        folder: null,
        image: imageOf(main.image),
        command: `${words(main.command)} ${words(main.args)}`.trim(),
        uses: [...settings.values()].flatMap(hostsIn),
        reaches: reachesOf(settings),
        settings,
        schedule: w.kind === 'CronJob' && typeof spec.schedule === 'string' ? spec.schedule : null,
        isOnce: w.kind === 'Job',
        file: path,
      },
    ]
  })
}

function processesOf(path: string, source: string): Container[] {
  return source.split('\n').flatMap((l): Container[] => {
    const m = /^([A-Za-z0-9_-]+):\s*(\S.*)$/.exec(l.trim())
    return m && m[1] !== 'release' ? [{ name: m[1]!, folder: folderOf(path), image: null, command: m[2]!, uses: [], reaches: [], settings: new Map(), schedule: null, isOnce: false, file: path }] : []
  })
}

/** Everything the texts say runs, in the order of the files. */
export function containersOf(texts: ReadonlyMap<string, string>): Container[] {
  return [...texts.keys()].sort().flatMap((path) => {
    try {
      const source = texts.get(path)!
      if (isProcfile(path)) return processesOf(path, source)
      return isCompose(path) ? composeOf(path, source) : isManifestFolder(path) ? workloadsOf(path, source) : []
    } catch {
      return []
    }
  })
}

/** The build and start files that do not read as what they are: a person hears which. A template of Helm is no broken file. */
export function brokenFiles(texts: ReadonlyMap<string, string>): string[] {
  const reads = (path: string, source: string): boolean => {
    const name = nameOf(path)
    try {
      if (/^(package|composer)\.json$/.test(name)) return typeof JSON.parse(source.replace(/^\uFEFF/, '')) === 'object'
      if (/^(pyproject|Cargo)\.toml$/.test(name)) Bun.TOML.parse(source)
      else if (isCompose(path)) Bun.YAML.parse(source)
      else if (isManifestFolder(path) && !/\{\{/.test(source)) for (const document of source.split(/^---(?=\s|$)/m)) Bun.YAML.parse(document)
      else if (name === 'pom.xml') return /<\/project>\s*(?:<!--[^]{0,2000}-->\s*)?$/.test(source)
      return true
    } catch {
      return false
    }
  }
  return [...texts].flatMap(([path, source]) => (source.trim() === '' || reads(path, source) ? [] : [path])).sort()
}
