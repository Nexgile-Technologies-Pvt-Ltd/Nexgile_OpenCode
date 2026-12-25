/** What docs/agents/releases.md says about the releases of one package, without a database, a file or a signature. */

export type KeyName = 'finance' | 'build'
/** What the settings say of each key. A name that is not in them is a key that nobody trusts. */
export type Keys = Partial<Record<KeyName, 'active' | 'revoked'>>

export interface PlainRun {
  id: string
  state: 'open' | 'failed' | 'done' | 'canceled'
}

export interface PlainRelease {
  id: string
  version: string
  state: 'installed' | 'retired' | 'revoked'
  /** Who signed the file that lies here, and when. */
  keys: KeyName[]
  signed: number
  other: boolean
  runs: PlainRun[]
  /** The last word of a person since its key was revoked: its runs may go on. */
  mayGoOn: boolean
  /** Nobody took it back since it was retired: with a trusted key, it is a retired one again. */
  isRetired: boolean
}

export interface PlainStop {
  release: string
  by: string
  form: 'pause' | 'end'
  /** Set since the key of its release was revoked the last time. */
  isSince: boolean
}

/** One file: which version it holds, who signed it, and when. `other`: the version is the same, and the files are not. */
export interface PlainFile {
  version: string
  keys: KeyName[]
  signed: number
  other?: boolean
}

const SETTINGS = 'server:settings'
const isOpen = ({ state }: PlainRun): boolean => state === 'open'

export class PlainReleases {
  releases: PlainRelease[] = []
  active: string | null = null
  stops: PlainStop[] = []
  /** How often each event stands in the record of the area. */
  events: Record<string, number> = {}
  /** Files of the watched folder that were refused: it is said once. */
  private refused: string[] = []

  copy(): PlainReleases {
    return Object.assign(new PlainReleases(), structuredClone({ releases: this.releases, active: this.active, stops: this.stops, events: this.events, refused: this.refused }))
  }

  private wrote(type: string): void {
    this.events[type] = (this.events[type] ?? 0) + 1
  }
  find(id: string): PlainRelease | undefined {
    return this.releases.find((one) => one.id === id)
  }
  private versionOf = (id: string | null): string => (id === null ? 'none' : (this.find(id)?.version ?? 'gone'))

  /** `id`: what the Runtime called it, when it is new. */
  install(file: PlainFile, trusted: Keys, id: string, fromFolder: boolean): string {
    const { version, keys, signed, other = false } = file
    const refuse = (why: string): string => {
      const name = JSON.stringify(file)
      if (!fromFolder || !this.refused.includes(name)) this.wrote('release.refused')
      if (fromFolder) this.refused.push(name)
      return `refused: ${why}`
    }
    if (!keys.some((key) => trusted[key] === 'active')) return refuse(keys.some((key) => trusted[key] === 'revoked') ? 'key_revoked' : 'unknown_key')
    const good = keys.filter((key) => trusted[key] === 'active')
    const there = this.releases.find((one) => one.version === version)
    if (there && there.other !== other) return refuse('version_taken')
    if (!there) {
      this.releases.push({ id, version, state: 'installed', keys: good, signed, other, runs: [], mayGoOn: false, isRetired: false })
      this.wrote('release.installed')
      return `new ${version}`
    }
    // The signature that was made last counts, so a company can change its key before it revokes the old one
    if (there.state === 'revoked' || signed > there.signed) {
      Object.assign(there, { keys: good, signed })
      this.wrote('release.signed_again')
      if (there.state === 'revoked') this.trust(there)
    }
    return `known ${version} ${there.state}`
  }

  activate(id: string, instead: string | null | undefined): string {
    const release = this.find(id)
    if (!release) return 'refused: not_found'
    if (release.state === 'revoked') return 'refused: release_revoked'
    if (this.active === id) return `active ${release.version} before ${release.version}`
    if (instead !== undefined && instead !== this.active) return `refused: another_is_active ${this.versionOf(this.active)}`
    const before = this.versionOf(this.active)
    Object.assign(release, { state: 'installed', isRetired: false })
    this.active = id
    this.wrote('release.activated')
    return `active ${release.version} before ${before}`
  }

  retire(id: string): string {
    const release = this.find(id)
    if (!release) return 'refused: not_found'
    if (release.state === 'revoked') return 'refused: release_revoked'
    this.retired(release)
    return `retired ${release.version} with ${release.runs.filter(isOpen).length} open`
  }

  private retired(release: PlainRelease): void {
    if (this.active === release.id) this.active = null
    if (!release.isRetired) this.wrote('release.retired')
    release.isRetired = true
    if (release.state !== 'revoked') release.state = 'retired'
  }

  remove(id: string): string {
    const release = this.find(id)
    if (!release) return 'refused: not_found'
    if (this.active === id || release.runs.length > 0) return 'refused: in_use'
    this.releases = this.releases.filter((one) => one !== release)
    this.wrote('release.deleted')
    return 'removed'
  }

  /** Studio says so. One that nobody trusts stays one that nobody trusts. */
  takeBack(version: string): string {
    const release = this.releases.find((one) => one.version === version)
    if (!release) return 'was active: no'
    const wasActive = this.active === release.id
    this.retired(release)
    return `was active: ${wasActive ? 'yes' : 'no'}`
  }

  // --- Keys

  /** A program starts with these settings. */
  followKeys(trusted: Keys): string {
    const changed: string[] = []
    for (const release of this.releases) {
      const isTrusted = release.keys.some((key) => trusted[key] === 'active')
      if (isTrusted === (release.state !== 'revoked')) continue
      changed.push(`${release.version} ${isTrusted ? 'trusted again' : 'revoked'}`)
      this.wrote(isTrusted ? 'release.trusted_again' : 'release.revoked')
      if (isTrusted) this.trust(release)
      else {
        release.state = 'revoked'
        release.mayGoOn = false
        for (const stop of this.stops) if (stop.release === release.id) stop.isSince = false
        if (release.runs.some(isOpen)) this.stop(release.id, SETTINGS, 'pause')
      }
    }
    return changed.sort().join(', ')
  }

  private trust(release: PlainRelease): void {
    release.state = release.isRetired ? 'retired' : 'installed'
    for (const stop of this.stops.filter((one) => one.release === release.id && one.by === SETTINGS)) this.lifted(stop)
  }

  // --- Runs

  start(run: string): string {
    const release = this.active === null ? undefined : this.find(this.active)
    if (!release) return 'refused: no_such_workflow'
    if (release.state === 'revoked') return 'refused: release_revoked'
    release.runs.push({ id: run, state: 'open' })
    return `run of ${release.version}`
  }

  private run(id: string): [PlainRelease, PlainRun] {
    for (const release of this.releases) for (const run of release.runs) if (run.id === id) return [release, run]
    throw new Error(`No run ${id}`)
  }

  end(id: string, state: 'failed' | 'done'): string {
    const [, run] = this.run(id)
    if (!isOpen(run)) return 'was over'
    run.state = state
    return state
  }

  retry(id: string): string {
    const [release, run] = this.run(id)
    // Somebody else was faster
    if (run.state !== 'failed') return 'goes on'
    if (release.state === 'revoked' && !release.mayGoOn && !this.stops.some((stop) => stop.release === release.id)) this.stop(release.id, SETTINGS, 'pause')
    run.state = 'open'
    return 'goes on'
  }

  // --- Stops

  /** What stands before the next step of a run. */
  heldBy(id: string): string | null {
    const found = this.stops.filter((stop) => stop.release === this.run(id)[0].id)
    return (found.find(({ form }) => form === 'end') ?? found[0])?.form ?? null
  }

  stop(release: string, by: string, form: PlainStop['form']): string {
    if (!this.find(release)) return 'refused: no_such_release'
    if (this.stops.some((one) => one.release === release && one.by === by && one.form === form)) return 'stopped before'
    this.stops.push({ release, by, form, isSince: true })
    this.wrote('stop.set')
    return 'stopped'
  }

  private lifted(stop: PlainStop): void {
    this.stops = this.stops.filter((one) => one !== stop)
    this.wrote('stop.lifted')
  }

  /** A person takes this one away. */
  lift(release: string, by: string, form: PlainStop['form']): string {
    const stop = this.stops.find((one) => one.release === release && one.by === by && one.form === form)
    if (!stop) return 'over'
    const its = this.find(release)
    if (its && stop.isSince) its.mayGoOn = true
    this.lifted(stop)
    return 'lifted'
  }

  /** The keeper of the stops looks: it ends what an `end` covers, and takes away the stops of a revoked release without an open run, and of one that is deleted. */
  look(): void {
    for (const stop of this.stops) if (!this.find(stop.release)) this.lifted(stop)
    for (const release of this.releases) {
      const stops = this.stops.filter((one) => one.release === release.id)
      if (stops.some(({ form }) => form === 'end')) for (const run of release.runs.filter(isOpen)) run.state = 'canceled'
      if (release.state !== 'revoked' || release.runs.some(isOpen) || stops.length === 0) continue
      // Nobody has decided: the next time that one of its runs goes on, somebody is asked again
      if (stops.some(({ isSince }) => isSince)) release.mayGoOn = false
      for (const stop of stops) this.lifted(stop)
    }
  }
}
