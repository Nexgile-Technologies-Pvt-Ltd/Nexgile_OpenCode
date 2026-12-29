/**
 * What has to come out when people work on projects of Studio in any order, for `any-order.integration.ts`. It says what the guides say
 * (docs/agents/projects.md, map-review.md and studio-releases.md) and takes nothing from the code.
 *
 * `follows` says whether an answer can come at this point: every step that is refused needs a reason of the guides, and none that goes
 * through may have one. What the packages say is known by its lines: the title and the owner of each file, and who wrote them.
 */

export type Who = 'owner' | 'admin' | 'second' | 'editor' | 'viewer'
export const APPROVERS: readonly Who[] = ['owner', 'admin', 'second']
export const HEAD = 'agent-package.yaml'
/** Nothing in the package names it, so it can come and go. */
export const PARCEL = 'object/parcel'
/** The package does not work without these. */
export const NEEDED = ['object/invoice', 'read/get-invoice', 'read/get-refund', 'rule/refund-allowed', 'action/book-refund']
export const fileOf = (key: string): string => `ontology/${key.replace('/', 's/')}.yaml`
export const entryOf = (path: string): string | null => /^ontology\/(\w+)s\/([\w-]+)\.yaml$/.exec(path)?.slice(1).join('/') ?? null

const DAY = 86_400_000
const MINUTE = 60_000

export interface Line {
  value: string
  by: Who
}
/** `title`: for the head of the package its number. `made`: who put the file there. */
export interface ModelFile {
  text: string
  title: Line
  owner: Line | null
  state: string | null
  made: Who
}
export interface Version {
  files: ReadonlyMap<string, ModelFile>
  /** The files that were taken out, and by whom. */
  gone: ReadonlyMap<string, Who>
}
type Words = Pick<Entry, 'title' | 'owner'>
export interface Entry {
  title: Line
  owner: Line
  made: Who
  /** `outside`: a draft without a file. `out`: somebody took it out. */
  where: 'package' | 'outside' | 'out'
  state: 'draft' | 'approved' | 'outdated'
  /** What is approved beside a draft. */
  before: Words | null
  given: readonly Who[]
  /** Counts up when somebody who has the entry open has to look again. */
  revision: number
  /** Its file says that it is approved. */
  says: boolean
}
export interface Release {
  id: string
  project: string
  /** The version of the project, and what its files say. */
  of: number
  key: string
  number: string
  forTests: boolean
  state: 'asked' | 'approved' | 'refused' | 'withdrawn' | 'published' | 'replaced' | 'taken_back'
  asked: Who
  reviewed: Who | null
  reportId: string | null
  signedWith: string | null
  /** The release whose files this one signs once more, with the report of newer tests. */
  againOf: string | null
}
interface Report {
  id: string
  key: string
  failed: boolean
  at: number
  addedAt: number
  /** The last day of an exception. */
  until: number | null
}
export interface Project {
  id: string
  /** The first one has the number 1. */
  versions: readonly Version[]
  map: ReadonlyMap<string, Entry>
  /** The map knows the files up to this version: whoever looks at it takes over what is new. */
  mapOf: number
  /** How many people approve an action that cannot be taken back. */
  people: number
  reports: readonly Report[]
  isDeleted: boolean
  /** Everybody who ever changed something in it. */
  touched: ReadonlySet<Who>
}
export interface World {
  now: number
  projects: ReadonlyMap<string, Project>
  releases: readonly Release[]
  /** The key that signs now, and all of them by their id. */
  key: string
  keys: ReadonlyMap<string, string>
  days: number | null
  signedIn: Readonly<Record<Who, number>>
}

export interface Seen {
  revision: number
  digest: string
  means: 'back' | 'out'
  content: Record<string, unknown>
}
export type Op = { who: Who } & (
  | { kind: 'save'; project: string; base: number; files: ReadonlyMap<string, string | null> }
  | { kind: 'restore'; project: string; base: number; from: number }
  | { kind: 'decide'; project: string; entry: string; seen: Seen; decision: 'approve' | 'reject' | 'bring_back' | 'stop' }
  | { kind: 'decide'; project: string; entry: string; seen: Seen; decision: 'change' | 'give'; to: string }
  | { kind: 'together'; project: string; entries: ReadonlyArray<{ entry: string; seen: Seen }> }
  | { kind: 'report'; project: string; about: string; failed: boolean; at: number }
  | { kind: 'allow'; project: string; report: string; until: number }
  | { kind: 'ask'; project: string; version: number; forTests: boolean }
  | { kind: 'approve' | 'signAgain'; project: string; release: string; report: string }
  | { kind: 'refuse' | 'withdraw' | 'takeBack'; project: string; release: string }
  | { kind: 'sign'; project: string; release: string; key: string }
  | { kind: 'remove' | 'bringBack'; project: string }
  | { kind: 'key'; instead: string }
  | { kind: 'days'; days: number | null }
)
/** What the server said: what it made, or why not. */
export type Said = { ok: true; body: any } | { ok: false; reason: string }
/** What stands in the files of a version now. */
export type Texts = (project: string, version: number) => ReadonlyMap<string, string>

/** `because`: everything that is in the way. `maybe`: what can be in the way, where the guides leave it to the page to say who it is. */
interface Rule {
  because: string[]
  maybe?: string[]
  /** What it is like after it, and the rows of the audit log. A sentence when the answer or the files are not right. */
  then(body: any): { world: World; rows: string[] } | string
}

// ── what the files say ───────────────────────────────────────────────────────

const line = (text: string, name: string): string | null => new RegExp(`^${name}: "?(.*?)"?$`, 'm').exec(text)?.[1] ?? null
export function linesOf(path: string, text: string): { title: string; owner: string | null; state: string | null } {
  return { title: line(text, path === HEAD ? 'version' : 'title') ?? '', owner: entryOf(path) ? line(text, 'owner') : null, state: entryOf(path) ? line(text, 'state') : null }
}
export const withTitle = (path: string, text: string, to: string): string => (path === HEAD ? text.replace(/^version: .*$/m, () => `version: "${to}"`) : text.replace(/^title: .*$/m, () => `title: ${to}`))

/** The files of a version in one word: the same for the same bytes. */
const KEYS = new WeakMap<ReadonlyMap<string, ModelFile>, string>()
export function keyOf({ files }: Pick<Version, 'files'>): string {
  const known = KEYS.get(files)
  if (known) return known
  const key = Bun.hash(JSON.stringify([...files].map(([path, { text }]) => [path, text]).sort())).toString(36)
  KEYS.set(files, key)
  return key
}

export const newest = (project: Project): Version => project.versions.at(-1)!
const same = (a: Words | null, b: Words | null): boolean => a !== null && b !== null && a.title.value === b.title.value && a.owner.value === b.owner.value
const numberOf = (version: Version): string => version.files.get(HEAD)!.title.value

/** A file as this person wrote it: what stood in it before stays with whoever wrote that. */
export function written(path: string, text: string, by: Who, was?: ModelFile): ModelFile {
  const { title, owner, state } = linesOf(path, text)
  const keep = (value: string, old: Line | null | undefined): Line => (old?.value === value ? old : { value, by })
  return { text, title: keep(title, was?.title), owner: owner === null ? null : keep(owner, was?.owner), state, made: was?.made ?? by }
}

// ── the map ──────────────────────────────────────────────────────────────────

/** Somebody looks at the map, or a decision or a release needs it: it takes over what the files say now. */
export function look(project: Project): Project {
  if (project.mapOf >= project.versions.length) return project
  const { files } = newest(project)
  const seen = project.versions[project.mapOf - 1]?.files ?? new Map<string, ModelFile>()
  const map = new Map(project.map)
  for (const path of new Set([...seen.keys(), ...files.keys()])) {
    const [key, file, entry] = [entryOf(path), files.get(path), map.get(entryOf(path) ?? '')]
    if (key === null) continue
    if (!file) {
      // nobody decided that it goes: with the same words it is approved again when its file comes back
      if (entry?.where === 'package') map.set(key, { ...entry, where: 'out', state: 'draft', before: entry.state === 'approved' ? { title: entry.title, owner: entry.owner } : entry.before, says: false, given: [], revision: entry.revision + 1 })
      continue
    }
    const words = { title: file.title, owner: file.owner!, made: file.made }
    const says = file.state === 'approved'
    if (!entry) map.set(key, { ...words, where: 'package', state: 'draft', before: null, given: [], says, revision: 1 })
    else if (!same(entry, words) || entry.where !== 'package' || entry.says !== says) map.set(key, { ...asFileSays(changed(entry, words), says), where: 'package' })
  }
  return { ...project, map, mapOf: project.versions.length }
}

/** The entry with these words: a draft, or approved again when they are what was approved before. */
function changed(entry: Entry, words: Words): Entry {
  const next = { ...entry, title: words.title, owner: words.owner, revision: entry.revision + 1 }
  if (same(entry.before, words)) return { ...next, state: 'approved', before: null, given: [] }
  if (same(entry, words)) return next
  return { ...next, state: 'draft', before: entry.state === 'approved' ? { title: entry.title, owner: entry.owner } : entry.before, given: [] }
}
/** Approved words in a file that does not say so are a draft: a Runtime knows only the file. */
const asFileSays = (entry: Entry, says: boolean): Entry => (entry.state === 'approved' && !says ? { ...entry, says, state: 'draft', before: { title: entry.title, owner: entry.owner }, given: [] } : { ...entry, says })

// ── who wrote it ─────────────────────────────────────────────────────────────

const publishedOf = (world: World, project: Project): Release[] => world.releases.filter((one) => one.project === project.id && one.state === 'published' && !one.forTests).sort((a, b) => a.of - b.of)
export const beforeOf = (world: World, project: Project): Release | null => publishedOf(world, project).at(-1) ?? null

/** What a release is about: the newest version, or the version of the published release that is signed once more. */
export type About = Pick<Release, 'of' | 'againOf'>
const versionOf = (project: Project, about?: About): Version => (about?.againOf ? project.versions[about.of - 1]! : newest(project))

/** Everybody who wrote something of this version that is in no published release before it: none of them approves it. What is signed once more is in none. */
export function writersOf(world: World, project: Project, about?: About): Set<Who> {
  const now = versionOf(project, about)
  const released = publishedOf(world, project).filter(({ id, of }) => !about?.againOf || (id !== about.againOf && of <= about.of)).map(({ of }) => project.versions[of - 1]!)
  const isReleased = (path: string, is: (file: ModelFile | undefined) => boolean): boolean => released.some(({ files }) => is(files.get(path)))
  const wrote = new Set<Who>()
  for (const [path, { title, owner, made }] of now.files) {
    if (!isReleased(path, (file) => file !== undefined)) wrote.add(made)
    if (!isReleased(path, (file) => file?.title.value === title.value)) wrote.add(title.by)
    if (owner && !isReleased(path, (file) => file?.owner?.value === owner.value)) wrote.add(owner.by)
  }
  for (const [path, by] of now.gone) if (!now.files.has(path) && released.length > 0 && !isReleased(path, (file) => file === undefined)) wrote.add(by)
  return wrote
}

// ── what a release needs ─────────────────────────────────────────────────────

export const newestReport = (project: Project, key = keyOf(newest(project))): Report | null => project.reports.findLast((one) => one.key === key) ?? null
const proves = (world: World, { failed, at, until }: Report): boolean =>
  (!failed || until !== null) && (until === null || until + DAY > world.now) && world.now - at <= 90 * DAY && (world.days === null || Math.floor((world.now - at) / DAY) < world.days)

/** The codes of what is missing, in the order of the page. `second_person` stands in `maybe` alone when only the page can say it. */
export function missing(world: World, looked: Project, forTests: boolean, approvedReport: string | null = null, about?: About): { sure: string[]; maybe: boolean } {
  const version = versionOf(looked, about)
  const { files } = version
  const inside = [...looked.map].filter(([, { where }]) => where === 'package')
  const sure: string[] = []
  // for tests nobody has to approve an entry, but what an agent works with has to say it in its file
  if (NEEDED.some((key) => !files.has(fileOf(key)) || (forTests && files.get(fileOf(key))!.state !== 'approved'))) sure.push('check')
  // the map is about the newest version: of an older one everything was approved with its release
  if (!forTests && keyOf(version) === keyOf(newest(looked)) && inside.some(([, { state }]) => state !== 'approved')) sure.push('map')
  const reports = [newestReport(looked, keyOf(version)), ...(approvedReport === null ? [] : [looked.reports.find(({ id }) => id === approvedReport)!])]
  if (!forTests && !reports.every((report) => report !== null && proves(world, report))) sure.push('tests')
  const [number, key] = [numberOf(newest(looked)), keyOf(newest(looked))]
  if (!about?.againOf && world.releases.some((one) => ['published', 'taken_back'].includes(one.state) && one.number === number && (one.key !== key || !one.forTests || forTests))) sure.push('number')
  // what a second person has approved stays approved
  if (forTests || approvedReport !== null) return { sure, maybe: false }
  if (APPROVERS.every((who) => writersOf(world, looked, about).has(who))) sure.push('second_person')
  return { sure, maybe: !sure.includes('second_person') && APPROVERS.every((who) => looked.touched.has(who)) }
}
/** The published release of these files that can be signed once more, because tests ran since it was signed. */
export const signableAgain = (world: World, project: Project): Release | null => {
  const [report, key] = [newestReport(project), keyOf(newest(project))]
  return (report && publishedOf(world, project).find((one) => one.key === key && one.reportId !== report.id)) || null
}
const ORDER = ['check', 'map', 'tests', 'number', 'second_person']
const notReady = (codes: string[]): string => `not_ready: ${codes.toSorted((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b)).join(', ')}`

// ── the steps ────────────────────────────────────────────────────────────────

const put = (world: World, project: Project): World => ({ ...world, projects: new Map(world.projects).set(project.id, project) })
const touch = (project: Project, who: Who): Project => ({ ...project, touched: new Set([...project.touched, who]) })
const withVersion = (project: Project, files: ReadonlyMap<string, ModelFile>, gone: ReadonlyMap<string, Who>): Project => ({ ...project, versions: [...project.versions, { files, gone }] })
const setRelease = (world: World, id: string, to: Partial<Release>): World => ({ ...world, releases: world.releases.map((one) => (one.id === id ? { ...one, ...to } : one)) })

const mayEdit = (who: Who): boolean => who !== 'viewer'
const mayApprove = (who: Who): boolean => APPROVERS.includes(who)
const hasSignedInLately = (world: World, who: Who): boolean => world.now - world.signedIn[who] <= 15 * MINUTE

function ruleOf(world: World, op: Op, texts: Texts): Rule {
  if (op.kind === 'key') {
    return {
      because: [...(mayApprove(op.who) ? [] : ['forbidden']), ...(hasSignedInLately(world, op.who) ? [] : ['reauth_required']), ...(op.instead === world.key ? [] : ['key_changed'])],
      then: ({ key }) => ({ world: { ...world, key: key.id, keys: new Map(world.keys).set(key.id, key.publicKey) }, rows: ['studio.signing.key_set'] }),
    }
  }
  if (op.kind === 'days') return { because: mayApprove(op.who) ? [] : ['forbidden'], then: () => ({ world: { ...world, days: op.days }, rows: op.days === world.days ? [] : ['studio.signing.changed'] }) }

  const project = world.projects.get(op.project)!
  const rule = ruleOfProject(world, project, op, texts)
  if (project.isDeleted && op.kind !== 'bringBack') rule.because.push('project_deleted')
  return rule
}

function ruleOfProject(world: World, project: Project, op: Exclude<Op, { kind: 'key' | 'days' }>, texts: Texts): Rule {
  const { who } = op
  const now = newest(project)
  const number = project.versions.length + 1
  const right = (may: boolean): string[] => (may ? [] : ['forbidden'])
  switch (op.kind) {
    case 'save': {
      const base = project.versions[op.base - 1]!
      const next = new Map(now.files)
      const gone = new Map(now.gone)
      const joined: string[] = []
      const because = right(mayEdit(who))
      for (const [path, mine] of op.files) {
        const [was, is] = [base.files.get(path), now.files.get(path)]
        if (mine === (was?.text ?? null) || mine === (is?.text ?? null)) continue
        if (was?.text === is?.text) {
          if (mine === null) { next.delete(path); gone.set(path, who) } else next.set(path, written(path, mine, who, is))
          continue
        }
        // two people changed this file: their changes go together when they are not about the same line
        const both = was && is && mine !== null ? join(was, is, written(path, mine, who, was)) : null
        if (!both) because.push('same_place_changed')
        else {
          joined.push(path)
          if (both.title !== is!.title || both.owner !== is!.owner || both.state !== is!.state) next.set(path, both)
        }
      }
      return {
        because,
        then({ saved, version, joined: said }) {
          if ([...next].every(([path, file]) => file === now.files.get(path)) && next.size === now.files.size) return saved ? 'it made a version of nothing' : { world, rows: [] }
          if (!saved || version.version !== number) return `it says version ${version.version}, and it is number ${number}`
          if (JSON.stringify(said?.files.toSorted() ?? []) !== JSON.stringify(joined.toSorted())) return `it says that it joined ${said?.files.join(', ') || 'nothing'}, and it was ${joined.join(', ') || 'nothing'}`
          for (const path of joined) {
            const text = texts(project.id, number).get(path) ?? ''
            const [is, file] = [linesOf(path, text), next.get(path)!]
            if (is.title !== file.title.value || is.owner !== (file.owner?.value ?? null) || is.state !== file.state) return `${path} says ${JSON.stringify(is)} after both changes`
            next.set(path, { ...file, text })
          }
          return { world: put(world, touch(withVersion(project, next, gone), who)), rows: ['studio.version.saved'] }
        },
      }
    }

    case 'restore': {
      const old = project.versions[op.from - 1]!
      return {
        because: [...right(mayEdit(who)), ...(op.base === project.versions.length ? [] : ['newer_version'])],
        then({ saved, version }) {
          if (keyOf(old) === keyOf(now)) return saved ? 'it made a version of nothing' : { world, rows: [] }
          if (!saved || version.version !== number) return `it says version ${version.version}, and it is number ${number}`
          const gone = new Map([...old.gone, ...[...now.files.keys()].filter((path) => !old.files.has(path)).map((path) => [path, who] as const)])
          return { world: put(world, touch(withVersion(project, old.files, gone), who)), rows: ['studio.version.restored'] }
        },
      }
    }

    case 'decide': return decideRule(world, look(project), op, texts)
    case 'together': {
      const looked = look(project)
      const isFree = op.entries.every(({ entry, seen }) => /^(object|read)/.test(entry) && looked.map.get(entry)!.revision === seen.revision && blocks(looked.map.get(entry)!, who).length === 0)
      return {
        because: [...right(mayApprove(who)), ...(isFree ? [] : ['some'])],
        then({ version }) {
          if (version !== number) return `it says version ${version}, and it is number ${number}`
          const [files, map] = [new Map(now.files), new Map(looked.map)]
          for (const { entry: key } of op.entries) {
            const approved = approvedNow(map.get(key)!)
            const file = fileWith(looked, key, approved, texts(project.id, number))
            if (typeof file === 'string') return file
            files.set(fileOf(key), file)
            map.set(key, approved)
          }
          return { world: put(world, { ...withVersion({ ...looked, map }, files, now.gone), mapOf: number }), rows: ['studio.version.saved', ...op.entries.map(() => 'studio.entry.approved')] }
        },
      }
    }

    case 'report': {
      const counts = newestReport(project)
      return {
        because: [...right(mayEdit(who)), ...(op.about === keyOf(now) ? [] : ['another_package']), ...(op.about === keyOf(now) && counts && op.at < Math.min(counts.at, counts.addedAt) ? ['older_tests'] : [])],
        then: ({ id, result }) => {
          if (result !== (op.failed ? 'failed' : 'passed')) return `the report says that the tests ${result}`
          return { world: put(world, { ...project, reports: [...project.reports, { id, key: op.about, failed: op.failed, at: op.at, addedAt: world.now, until: null }] }), rows: [`studio.test_report.added ${id}`] }
        },
      }
    }
    case 'allow': {
      // of a published version too: its tests can run again, and whoever wrote it allows nothing there either
      const [{ key } = { key: '' }] = project.reports.filter(({ id }) => id === op.report)
      const again = publishedOf(world, project).find((one) => one.key === key)
      const counts = newestReport(project, again?.key)
      return {
        because: [
          ...right(mayApprove(who)), ...(hasSignedInLately(world, who) ? [] : ['reauth_required']), ...(counts?.id === op.report ? [] : ['report_changed']),
          ...(writersOf(world, project, again && { of: again.of, againOf: again.id }).has(who) ? ['edited_by_you'] : []),
        ],
        maybe: project.touched.has(who) ? ['edited_by_you'] : [],
        then: ({ id }) => ({ world: put(world, { ...(!again || again.key === keyOf(now) ? look(project) : project), reports: [...project.reports, { ...counts!, id, until: op.until }] }), rows: [`studio.test_report.exception_given ${id}`] }),
      }
    }

    case 'ask': {
      const looked = look(project)
      const open = world.releases.find((one) => one.project === project.id && one.forTests === op.forTests && one.againOf === null && isOpen(one))
      const needs = missing(world, looked, op.forTests)
      return {
        because: [...right(op.forTests ? mayApprove(who) : mayEdit(who)), ...(op.version === project.versions.length ? [] : ['newer_version']), ...(open?.key === keyOf(now) ? ['already_asked'] : []), ...(needs.sure.length > 0 ? [notReady(needs.sure)] : [])],
        maybe: needs.maybe ? [notReady([...needs.sure, 'second_person'])] : [],
        then({ id }) {
          const release: Release = {
            id, project: project.id, of: project.versions.length, key: keyOf(now), number: numberOf(now), forTests: op.forTests, state: op.forTests ? 'approved' : 'asked', asked: who, reviewed: null, reportId: null, signedWith: null, againOf: null,
          }
          const after = open ? setRelease(world, open.id, { state: 'withdrawn' }) : world
          return { world: put({ ...after, releases: [...after.releases, release] }, looked), rows: [...(open ? ['studio.release.withdrawn'] : []), 'studio.release.asked'] }
        },
      }
    }
    case 'remove': {
      const isInUse = world.releases.some((one) => one.project === project.id && one.state === 'published')
      return { because: [...right(mayEdit(who)), ...(isInUse ? ['has_releases'] : [])], then: () => ({ world: put(world, { ...project, isDeleted: true }), rows: ['studio.project.deleted'] }) }
    }
    case 'bringBack': return { because: right(mayEdit(who)), then: () => ({ world: put(world, { ...project, isDeleted: false }), rows: project.isDeleted ? ['studio.project.brought_back'] : [] }) }
    default: return releaseRule(world, project, op)
  }
}

export const isOpen = ({ state }: Pick<Release, 'state'>): boolean => state === 'asked' || state === 'approved'

function releaseRule(world: World, project: Project, op: Extract<Op, { release: string }>): Rule {
  const { who } = op
  const release = world.releases.find(({ id }) => id === op.release)!
  const is = (...states: Array<Release['state']>): string[] => (states.includes(release.state) ? [] : ['not_open'])
  const right = (may: boolean): string[] => (may ? [] : ['forbidden'])
  const lately = hasSignedInLately(world, who) ? [] : ['reauth_required']
  if (op.kind === 'withdraw') {
    return { because: [...right(mayEdit(who)), ...is('asked', 'approved', 'withdrawn')], then: () => ({ world: setRelease(world, release.id, { state: 'withdrawn' }), rows: release.state === 'withdrawn' ? [] : ['studio.release.withdrawn'] }) }
  }
  if (op.kind === 'refuse') return { because: [...right(mayApprove(who)), ...is('asked', 'approved')], then: () => ({ world: setRelease(world, release.id, { state: 'refused', reviewed: who }), rows: ['studio.release.refused'] }) }
  if (op.kind === 'takeBack') return { because: [...right(mayApprove(who)), ...is('published')], then() {
    // nobody signs again what was taken back
    const open = openAgain(world, project)
    const after = open?.againOf === release.id ? setRelease(world, open.id, { state: 'withdrawn' }) : world
    return { world: setRelease(after, release.id, { state: 'taken_back' }), rows: [...(after === world ? [] : ['studio.release.withdrawn']), 'studio.release.taken_back'] }
  } }

  const about = op.kind === 'signAgain' ? { of: release.of, againOf: release.id } : release
  const isNewest = release.key === keyOf(newest(project))
  const looked = isNewest || about.againOf === null ? look(project) : project
  const needs = missing(world, looked, release.forTests, op.kind === 'sign' ? release.reportId : null, about)
  if (op.kind === 'signAgain') return signAgainRule(world, looked, release, op, needs)
  // of an outdated request nobody hears that something is missing: it can never go on
  const isOutdated = release.againOf === null && !isNewest
  const because = [...right(mayApprove(who)), ...lately, ...(isOutdated ? ['outdated'] : needs.sure.length > 0 ? [notReady(needs.sure)] : [])]
  const maybe = needs.maybe && !isOutdated ? [notReady([...needs.sure, 'second_person'])] : []
  if (op.kind === 'approve') {
    return {
      because: [...because, ...is('asked'), ...(writersOf(world, project, release).has(who) ? ['edited_by_you'] : []), ...(newestReport(project, release.key)?.id === op.report ? [] : ['report_changed'])],
      maybe: [...maybe, ...(project.touched.has(who) ? ['edited_by_you'] : [])],
      then: () => ({ world: setRelease(put(world, looked), release.id, { state: 'approved', reviewed: who, reportId: op.report }), rows: ['studio.release.approved'] }),
    }
  }
  const isAnotherKey = op.kind === 'sign' && op.key !== world.key
  return {
    because: [...because, ...is('approved'), ...(isAnotherKey ? ['key_changed'] : [])], maybe,
    then() {
      const before = put(world, looked)
      // it takes the place of the release whose files it signs
      const after = release.againOf === null ? before : setRelease(before, release.againOf, { state: 'replaced' })
      return { world: setRelease(after, release.id, { state: 'published', signedWith: world.key }), rows: ['studio.release.published'] }
    },
  }
}

const openAgain = (world: World, project: Project): Release | undefined => world.releases.find((one) => one.project === project.id && one.againOf !== null && isOpen(one))

/** One more signature of a published release: with newer tests, under its number, and otherwise like every request. */
function signAgainRule(world: World, looked: Project, release: Release, op: { who: Who; report: string }, needs: ReturnType<typeof missing>): Rule {
  const open = openAgain(world, looked)
  const report = newestReport(looked, release.key)
  return {
    because: [
      ...(mayEdit(op.who) ? [] : ['forbidden']), ...(release.state === 'published' && !release.forTests ? [] : ['not_open']), ...(open?.againOf === release.id ? ['already_asked'] : []),
      ...(report && report.id !== release.reportId ? [] : ['no_newer_tests']), ...(report?.id === op.report ? [] : ['report_changed']), ...(needs.sure.length > 0 ? [notReady(needs.sure)] : []),
    ],
    maybe: needs.maybe ? [notReady([...needs.sure, 'second_person'])] : [],
    then({ id }) {
      const next: Release = { ...release, id, state: 'asked', asked: op.who, reviewed: null, reportId: null, signedWith: null, againOf: release.id }
      const after = open ? setRelease(world, open.id, { state: 'withdrawn' }) : world
      return { world: put({ ...after, releases: [...after.releases, next] }, looked), rows: [...(open ? ['studio.release.withdrawn'] : []), 'studio.release.asked'] }
    },
  }
}

/** Both changes of one file, or null when they are about the same line. */
function join(was: ModelFile, is: ModelFile, mine: ModelFile): ModelFile | null {
  const valueOf = (one: Line | string | null): string | null => (typeof one === 'object' ? (one?.value ?? null) : one)
  const pick = <T extends Line | string | null>(name: 'title' | 'owner' | 'state'): T | undefined => {
    const [a, b, c] = [was, is, mine].map((file) => file[name] as T) as [T, T, T]
    if (valueOf(c) === valueOf(a) || valueOf(c) === valueOf(b)) return b
    return valueOf(a) === valueOf(b) ? c : undefined
  }
  const [title, owner, state] = [pick<Line>('title'), pick<Line | null>('owner'), pick<string | null>('state')]
  return title === undefined || owner === undefined || state === undefined ? null : { ...is, title, owner, state }
}

/** Why this person cannot approve the entry. */
function blocks({ where, state, owner, given }: Entry, who: Who, needed = 1): string[] {
  if (where === 'out' || state === 'approved') return ['nothing_to_approve']
  // where two people are needed, the owner is one of them
  const isOwnersPlace = isOthers(owner.value, who) && given.length + 1 >= needed && given.every((one) => isOthers(owner.value, one))
  return [...(isOwnersPlace ? ['other_owner'] : []), ...(given.includes(who) ? ['you_did'] : [])]
}
/** The owner in a file is a role, or the address of one of these people, which begins with who they are. */
const isOthers = (owner: string, who: Who): boolean => owner.startsWith('person:') && !owner.startsWith(`person:${who}-`)

const approvedNow = (entry: Entry): Entry => ({ ...entry, where: 'package', state: 'approved', before: null, given: [], says: true, revision: entry.revision + 1 })

/** The file of an entry after a decision: what it says, and who wrote it. */
function fileWith(project: Project, key: string, { title, owner, state, made }: Entry, texts: ReadonlyMap<string, string>): ModelFile | string {
  const text = texts.get(fileOf(key)) ?? ''
  const is = linesOf(fileOf(key), text)
  if (is.title !== title.value || is.owner !== owner.value || is.state !== state) return `the file of ${key} says ${JSON.stringify(is)}, and it is ${JSON.stringify([title.value, owner.value, state])}`
  return { text, title, owner, state, made: newest(project).files.get(fileOf(key))?.made ?? made }
}

function decideRule(world: World, project: Project, op: Extract<Op, { kind: 'decide' }>, texts: Texts): Rule {
  const { who, entry: key, decision } = op
  const entry = project.map.get(key)!
  const isInside = entry.where === 'package'
  const number = project.versions.length + 1
  const because = mayApprove(who) ? [] : ['forbidden']
  if (entry.revision !== op.seen.revision) return { because: [...because, 'changed', 'decided'], then: () => 'nobody has seen this entry as it is now' }
  if (entry.where === 'out' && decision !== 'bring_back') because.push('nothing_to_approve')

  /** The entry after the decision. `file`: it stands in the package, or not any more, and that is a new version. */
  const done = (next: Entry, file: 'written' | 'gone' | null, row: string, wrote: boolean) => ({ version }: { version: number | null }): ReturnType<Rule['then']> => {
    if (version !== (file ? number : null)) return `it says version ${version}, and it is ${file ? `number ${number}` : 'none'}`
    let after: Project = { ...project, map: new Map(project.map).set(key, next) }
    if (file) {
      const [files, gone] = [new Map(newest(project).files), new Map(newest(project).gone)]
      if (file === 'gone') { files.delete(fileOf(key)); gone.set(fileOf(key), who) } else {
        const made = fileWith(project, key, next, texts(project.id, number))
        if (typeof made === 'string') return made
        files.set(fileOf(key), made)
      }
      after = { ...withVersion(after, files, gone), mapOf: number }
    }
    return { world: put(world, wrote ? touch(after, who) : after), rows: [...(file ? ['studio.version.saved'] : []), row] }
  }
  const says = (words: Entry): Entry => ({ ...words, says: words.state === 'approved' })
  const up = { ...entry, revision: entry.revision + 1 }
  const rewritten = (next: Entry, row: string) => done(isInside ? says(next) : next, isInside ? 'written' : null, row, true)

  switch (decision) {
    case 'approve': {
      const needed = key.startsWith('action/') ? project.people : 1
      because.push(...blocks(entry, who, needed))
      const given = [...entry.given, who]
      const isEnough = given.length >= needed
      return { because, then: isEnough ? done(approvedNow(entry), 'written', 'studio.entry.approved', false) : done({ ...up, given }, null, 'studio.entry.approved', false) }
    }
    case 'reject': {
      if (op.seen.means !== (entry.before ? 'back' : 'out')) because.push('changed')
      if (entry.before) return { because, then: rewritten({ ...up, ...entry.before, state: 'approved', before: null, given: [] }, 'studio.entry.rejected') }
      return { because, then: done({ ...up, where: 'out', state: 'draft', given: [], says: false }, isInside ? 'gone' : null, 'studio.entry.rejected', true) }
    }
    case 'change': {
      if (op.to === entry.title.value) return { because, then: ({ version }) => (version === null ? { world: put(world, project), rows: [] } : 'the same words made a version') }
      return { because, then: rewritten(changed(entry, { title: { value: op.to, by: who }, owner: entry.owner }), 'studio.entry.changed') }
    }
    case 'give': {
      if (op.to === entry.owner.value) because.push('same_owner')
      return { because, then: rewritten(changed(entry, { title: entry.title, owner: { value: op.to, by: who } }), 'studio.entry.given') }
    }
    case 'bring_back': {
      if (entry.where !== 'out') because.push('changed')
      return { because, then: done({ ...up, where: 'outside', state: 'draft', before: null, given: [], made: who }, null, 'studio.entry.brought_back', true) }
    }
    case 'stop': {
      if (entry.state !== 'approved' && !entry.before) because.push('nothing_to_stop')
      if (isOthers(entry.owner.value, who)) because.push('other_owner')
      if (entry.state === 'approved') return { because, then: rewritten({ ...up, state: 'outdated', given: [] }, 'studio.entry.stopped') }
      return { because, then: done({ ...up, before: null, given: [] }, null, 'studio.entry.stopped', true) }
    }
  }
}

/** Whether this answer can come at this point, and what is true after it. A sentence when it cannot. */
export function follows(world: World, op: Op, said: Said, texts: Texts): { world: World; rows: string[] } | string {
  const { because, maybe = [], then } = ruleOf(world, op, texts)
  if (!said.ok) return because.includes(said.reason) || maybe.includes(said.reason) ? { world, rows: [] } : `it was refused with "${said.reason}", and what is in the way is ${because.map((one) => `"${one}"`).join(', ') || 'nothing'}`
  if (because.length > 0) return `it went through, although there is ${because.map((one) => `"${one}"`).join(', ')}`
  return then(said.body)
}
