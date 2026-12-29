/**
 * What happens in Studio in any order (STU-2, STU-8, ONT-6). An editor, two admins and an owner change files, also on a version that is not
 * the newest one any more, decide about the entries of the map, restore versions, add reports of tests, ask for releases, approve, sign and
 * take them back, change the key, delete the project and bring it back. The order is random, and up to three of them do it at the same moment.
 *
 * After each step everything is held against `any-order-model.ts`, which says what the guides say:
 *   - no saved change is lost, and what is refused changes nothing;
 *   - an entry counts as approved when enough people approved exactly these words, and not longer than these words stand there;
 *   - a release can be asked for, approved and signed exactly when the page says that nothing is missing;
 *   - nobody approves what they wrote themselves, and whoever wrote nothing is never told that they did;
 *   - a signed file has the bytes that were approved, and a Runtime that knows the key takes it;
 *   - a number stands for one set of files, in two projects of one name too;
 *   - the files of a release can be signed again when their tests ran again since then, by the same rules, and then exactly one of its signatures counts;
 *   - each step is in the audit log once, by whom it was, in the order in which it counted;
 *   - and in the end nobody is stuck: whoever does what the page asks for gets a release.
 *
 * Each run has a number. To repeat one: `ANY_ORDER=17 bun run test:platform studio/releases/__tests__/any-order`; to try more: `ANY_ORDER=1000-1200`.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { digestPackage, unpackPackage, verifyRelease } from '@nexgile/agent-spec/release'
import { checkReport } from '@nexgile/agent-spec/test-report'
import { StudioPackage, StudioProject, type StudioFileInput } from '@nexgile/platform-client'
import { randomOf, type Random } from '../../../../test/helpers/random.ts'
import { addMember, type Answer, type Person } from '../../../../test/helpers/two-orgs.ts'
import { keyOf as keyInMap, REFUND } from '../../ontology/__tests__/map-world.ts'
import { packageReading } from '../../reading/index.ts'
import { closePackageReading } from '../../reading/index.ts'
import {
  APPROVERS, beforeOf, entryOf, fileOf, follows, HEAD, isOpen, keyOf, linesOf, look, missing, NEEDED, newest, newestReport, PARCEL, type Op, type Project, type Release, type Said, type Seen, signableAgain, type Who, withTitle, type World, writersOf, written,
} from './any-order-model.ts'
import { DAY, releasesWorld, reportOf, type PackageFiles, type ReleasesWorld } from './releases-world.ts'

setDefaultTimeout(600_000)

const STEPS = 24
const [FIRST = 1, LAST = process.env.ANY_ORDER ? FIRST : 10] = (process.env.ANY_ORDER ?? '').split('-').filter(Boolean).map(Number)

/** A few words only, so that somebody often writes what stood there before. */
const TITLES = ['One', 'Two', 'Three']
/** What stands there before the random steps, one after the other: most of what can go wrong needs approvals first. */
const STARTS = ['nothing', 'release', 'old words', 'a file is gone', 'map', 'signed'] as const
const NUMBERS = ['1.0.0', '1.1.0', '2.0.0']
const PARCEL_FILE = 'id: parcel\ntitle: Parcel\ntable: public.parcel\nkey: [id]\nfields: { id: { type: integer } }\nstate: draft\nsource: { kind: database, ref: ledgerly, place: public.parcel }\nowner: role:finance-head\nvalid: { from: 2020-01-01, until: null }\n'
const AGENT = 'agents/letter-reader.yaml'

let r: ReleasesWorld
let A: Record<Who, Person>
let key: { id: string; publicKey: string }
beforeAll(async () => {
  r = await releasesWorld('any')
  A = { ...r.m.c.members.A, second: await r.m.w.signIn(`second-${Date.now().toString(36)}@a.test`) }
  await addMember(r.m.w, r.m.c.orgA.id, A.second, 'admin')
  key = (await r.haveKey()).key!
}, 120_000)
afterAll(async () => {
  closePackageReading()
  await r?.m.w.close()
})

/** What an answer says in one word when it is a no. */
function said({ status, body }: Answer): Said {
  if (status < 300) return { ok: true, body }
  const { code, details } = body.error ?? {}
  if (details?.reason !== 'not_ready') return { ok: false, reason: details?.reason ?? code ?? String(status) }
  return { ok: false, reason: `not_ready: ${details.needs.map((need: { code: string }) => need.code).join(', ')}` }
}

/** All orders of a few steps. */
const orders = <T>(of: readonly T[]): T[][] => (of.length < 2 ? [[...of]] : of.flatMap((first, at) => orders(of.toSpliced(at, 1)).map((rest) => [first, ...rest])))

/** The files without what somebody can change here: the rest has to stay as it was. */
async function restOf(files: ReadonlyMap<string, string>): Promise<unknown> {
  const texts = [...files].map(([path, content]) => ({ path, content })).sort((a, b) => (a.path < b.path ? -1 : 1))
  const values = await packageReading().values(texts)
  return texts.map(({ path, content }, at) => {
    if (!entryOf(path) && path !== AGENT) return [path, path === HEAD ? withTitle(path, content, '0.0.0') : content]
    const { title: _title, owner: _owner, state: _state, approved: _approved, ...rest } = values[at] as Record<string, unknown>
    return [path, rest]
  })
}

interface Step {
  op: Op
  send(): Promise<Answer>
}

class Story {
  readonly told: string[] = []
  private world: World
  private readonly first: ReadonlyMap<string, string>
  /** What somebody saw of an entry, also a while ago: they decide with that. */
  private readonly looks = new Map<string, Seen[]>()
  private readonly signed = new Map<string, Uint8Array>()
  private lastRow = ''
  private readonly deeds: Array<() => Promise<Step | null>>

  constructor(private readonly random: Random, private readonly name: string) {
    this.first = new Map([...REFUND.map(({ path, content }) => [path, path === HEAD ? content.replace('name: refund', `name: ${name}`) : content] as const), [fileOf(PARCEL), PARCEL_FILE]])
    this.world = { now: r.m.w.clock.now, projects: new Map(), releases: [], key: key.id, keys: new Map([[key.id, key.publicKey]]), days: null, signedIn: { owner: 0, admin: 0, second: 0, editor: 0, viewer: 0 } }
    // each order has a mix of its own, because what goes wrong needs the same few things after each other
    const some = (deed: () => Promise<Step | null>, ...often: number[]): Array<() => Promise<Step | null>> => Array.from({ length: random.one(often) }, () => deed)
    this.deeds = [
      ...some(() => this.onward(), 6, 10, 14), ...some(async () => this.edits(), 2, 4), ...some(async () => this.restores(), 1, 2, 3), ...some(() => this.decides(), 2, 4), ...some(() => this.approvesTogether(), 0, 1),
      ...some(async () => this.addsReport(), 0, 1), ...some(async () => this.asks(), 1, 3), ...some(() => this.goesOn(), 1, 3), ...some(async () => this.takesBack(), 0, 1), ...some(() => this.signsAgain(), 0, 2, 4), ...some(async () => this.setsKey(), 0, 0, 1),
      ...some(async () => this.setsDays(), 0, 0, 1), ...some(async () => this.removes(), 0, 0, 1),
    ]
  }

  private say = (line: string): void => void this.told.push(line)
  private project(): Project {
    return this.random.one([...this.world.projects.values()])
  }
  private who = (...of: Who[]): Who => this.random.one(of)

  // ── the beginning ──────────────────────────────────────────────────────────

  private async signIn(): Promise<void> {
    for (const who of [...APPROVERS, 'editor', 'viewer'] as const) {
      A[who] = await r.fresh(A[who])
      this.world = { ...this.world, signedIn: { ...this.world.signedIn, [who]: r.m.w.clock.now } }
    }
  }

  private url = (project: string, rest = ''): string => `/api/v1/orgs/${r.m.c.orgA.id}/studio/projects/${project}${rest}`
  private async get(url: string, who: Who = 'viewer'): Promise<any> {
    const answer = await r.m.w.call(A[who], 'GET', url)
    if (answer.status !== 200) throw new Error(`GET ${url.replace(/.*projects/, '')} answered ${answer.status} ${answer.text.slice(0, 300)}`)
    return answer.body
  }

  private async makes(who: Who, texts: ReadonlyMap<string, string>): Promise<void> {
    const files: StudioFileInput[] = [...texts].map(([path, content]) => ({ path, content }))
    const answer = await r.m.w.call(A[who], 'POST', this.url('').slice(0, -1), { title: `Refunds of ${who}`, files })
    if (answer.status !== 201) throw new Error(answer.text.slice(0, 300))
    const { id } = StudioProject.parse(answer.body)
    const made: Project = {
      id, versions: [{ files: new Map([...texts].map(([path, text]) => [path, written(path, text, who)])), gone: new Map() }], map: new Map(), mapOf: 0, people: 2, reports: [], isDeleted: false, touched: new Set([who]),
    }
    const isOneEnough = this.random.chance(0.3)
    if (isOneEnough) expect((await r.m.w.call(A.admin, 'PATCH', this.url(id, '/map'), { peopleForFinal: 1 })).status).toBe(200)
    this.world = { ...this.world, projects: new Map(this.world.projects).set(id, isOneEnough ? { ...look(made), people: 1 } : made) }
    this.say(`${who} makes a project with ${files.length} files`)
  }

  async begin(start: (typeof STARTS)[number]): Promise<void> {
    r.m.w.clock.now += 5 * 60_000
    await this.signIn()
    // each order begins alike, so that one number is always the same order
    expect((await r.signing(A.owner, 'PATCH', '', { reportDays: null })).status).toBe(200)
    key = (await r.key(A.viewer)).key!
    this.world = { ...this.world, now: r.m.w.clock.now, key: key.id, keys: new Map([[key.id, key.publicKey]]) }
    const files = new Map(this.first)
    if (this.random.chance(0.4)) files.delete(fileOf(PARCEL))
    await this.makes('editor', files)
    this.lastRow = (await this.rows()).at(-1)!.id
    // most orders are about what comes after the first approvals
    const [id] = this.world.projects.keys()
    if (start === 'map' || start === 'a file is gone') await this.approvesAll(id!)
    if (start === 'release') await this.comesTo(id!, 'approved')
    if (start === 'signed') {
      await this.comesTo(id!, 'published')
      // the tests run again, some of them fail, and somebody asks for the new signature
      const project = this.world.projects.get(id!)!
      await this.does([this.addsReport(project, project.versions.length, this.random.chance(0.2), 0)!])
      const [release] = this.world.releases.filter(({ state }) => state === 'published')
      if (release) await this.does([this.again(release, 'editor')])
      for (const step of ['approve', 'sign'] as const) {
        const open = this.world.releases.find((one) => one.againOf !== null && isOpen(one))
        if (open && this.random.chance(0.6)) await this.does([await this.releaseStep(open, step, this.who(...APPROVERS))])
      }
      this.deeds.push(...Array.from({ length: 8 }, () => () => this.signsAgain()), ...Array.from({ length: 6 }, () => () => this.goesOn()))
    }
    if (start === 'a file is gone') {
      const { files } = newest(this.world.projects.get(id!)!)
      const path = this.random.one([...files.keys()].filter((one) => entryOf(one)))
      for (const text of [null, files.get(path)!.text]) {
        const project = this.world.projects.get(id!)!
        await this.does([this.save(project, 'editor', project.versions.length, new Map([[path, text]]))])
        if (this.random.chance(0.7)) await this.looksAt(id!)
      }
    }
    if (start === 'old words') {
      // what somebody wrote was in no release, and comes back after one
      const path = fileOf('rule/refund-allowed')
      for (const [who, title] of [[this.who(...APPROVERS), 'Three'], ['editor', 'Two']] as const) {
        const project = this.world.projects.get(id!)!
        await this.does([this.save(project, who, project.versions.length, new Map([[path, withTitle(path, newest(project).files.get(path)!.text, title)]]))])
      }
      if (await this.comesTo(id!, 'published')) await this.does([this.restores(this.world.projects.get(id!)!, 2, 'editor')])
    }
  }

  private async approvesAll(id: string): Promise<void> {
    for (const who of ['admin', 'owner'] as const) {
      await this.looksAt(id)
      for (const entry of this.world.projects.get(id)!.map.keys()) {
        const step = await this.decision(this.world.projects.get(id)!, entry, 'approve', who)
        if (this.world.projects.get(id)!.map.get(entry)!.state !== 'approved') await this.does([step])
      }
    }
  }

  // ── what people do ─────────────────────────────────────────────────────────

  private step(op: Op, method: string, url: string, body?: unknown): Step {
    return { op, send: () => r.m.w.call(A[op.who], method, url, body) }
  }
  private save(project: Project, who: Who, base: number, files: Map<string, string | null>): Step {
    const sent = [...files]
    const body = { base, files: sent.flatMap(([path, content]) => (content === null ? [] : [{ path, content }])), deleted: sent.flatMap(([path, content]) => (content === null ? [path] : [])) }
    return this.step({ kind: 'save', project: project.id, who, base, files }, 'POST', this.url(project.id, '/versions'), body)
  }

  /** Somebody saves what they changed, on the newest version or on the one that their page still shows. */
  private edits(project = this.project()): Step {
    const who = this.who('editor', 'editor', 'editor', 'editor', 'second', 'admin', 'owner', 'viewer')
    const base = Math.max(1, project.versions.length - (this.random.chance(0.35) ? this.random.one([1, 2, 5]) : 0))
    const { files } = project.versions[base - 1]!
    const changed = new Map<string, string | null>()
    for (let count = this.random.one([1, 1, 2]); count > 0; count--) {
      const path = this.random.one([HEAD, AGENT, fileOf(PARCEL), fileOf(PARCEL), ...[...files.keys()].filter((one) => entryOf(one))])
      const text = files.get(path)?.text
      const isParcel = path === fileOf(PARCEL)
      if (text === undefined) changed.set(path, isParcel ? withTitle(path, PARCEL_FILE, this.random.one(TITLES)) : this.first.get(path)!)
      else if (this.random.chance(isParcel ? 0.4 : 0.05) && path !== HEAD && path !== AGENT) changed.set(path, null)
      // anybody who may edit can type it, and it says nothing
      else if (this.random.chance(0.1) && entryOf(path)) changed.set(path, text.replace(/^state: .*$/m, () => `state: ${this.random.one(['approved', 'draft'])}`))
      else changed.set(path, withTitle(path, text, path === HEAD ? this.random.one(NUMBERS) : this.random.one([...TITLES, linesOf(path, this.first.get(path)!).title])))
    }
    return this.save(project, who, base, changed)
  }

  private restores(project = this.project(), from = this.oldVersion(project), who = this.who('editor', 'editor', 'editor', 'second', 'admin')): Step {
    const base = Math.max(1, project.versions.length - (this.random.chance(0.15) ? 1 : 0))
    return this.step({ kind: 'restore', project: project.id, who, from, base }, 'POST', this.url(project.id, `/versions/${from}/restore`), { base })
  }
  /** Often the one before the last change, or before the last release. */
  private oldVersion(project: Project): number {
    const released = this.world.releases.findLast((one) => one.project === project.id && one.state === 'published')?.of ?? 1
    return this.random.one([Math.max(1, project.versions.length - 1), Math.max(1, released - 1), this.random.one(project.versions.map((_, at) => at + 1))])
  }

  /** Opens an entry, and keeps what it said. */
  private async opens(project: Project, entry: string): Promise<Seen> {
    const { revision, digest, rejectMeans: means, content } = await this.get(this.url(project.id, `/map/entries/${entry}`), 'admin')
    this.looked(project.id)
    const seen: Seen = { revision, digest, means, content }
    const all = this.looks.get(`${project.id} ${entry}`) ?? []
    if (all.at(-1)?.revision !== revision) this.looks.set(`${project.id} ${entry}`, [...all, seen])
    return seen
  }
  /** A page that showed the map took over what was new. */
  private looked(id: string): Project {
    const project = look(this.world.projects.get(id)!)
    this.world = { ...this.world, projects: new Map(this.world.projects).set(id, project) }
    return project
  }

  private async decision(project: Project, entry: string, decision: Extract<Op, { kind: 'decide' }>['decision'], who: Who, isOld = false): Promise<Step> {
    let seen = await this.opens(project, entry)
    if (isOld) seen = this.random.one(this.looks.get(`${project.id} ${entry}`)!)
    const owner = this.random.one(['role:finance-head', 'role:finance-lead', `person:${A[this.who(...APPROVERS)].email}`])
    const to = decision === 'give' ? owner : this.random.one(TITLES)
    const body = {
      approve: { seen: seen.digest }, reject: { note: 'No.', means: seen.means }, bring_back: {}, stop: { note: 'It is not right any more.' }, change: { content: { ...seen.content, title: to } }, give: { owner: to },
    }[decision]
    const op = { kind: 'decide', project: project.id, who, entry, seen, decision, ...(decision === 'change' || decision === 'give' ? { to } : {}) } as Op
    return this.step(op, 'POST', this.url(project.id, `/map/entries/${entry}`), { decision, revision: seen.revision, ...body })
  }

  private async decides(project = this.project()): Promise<Step | null> {
    if (project.isDeleted) return null
    const { map } = await this.looksAt(project.id)
    const entry = this.random.one([...map.keys(), ...(map.has(PARCEL) ? [PARCEL, PARCEL] : [])])
    const { where } = map.get(entry)!
    const decision = where === 'out' ? this.random.one(['bring_back', 'bring_back', 'approve'] as const) : this.random.one(['approve', 'approve', 'approve', 'change', 'change', 'give', 'reject', 'stop'] as const)
    // without one of these entries the package does nothing
    if (decision === 'reject' && entry !== PARCEL && !map.get(entry)!.before && this.random.chance(0.8)) return null
    return this.decision(project, entry, decision, this.who('admin', 'admin', 'owner', 'owner', 'second', 'second', 'editor'), this.random.chance(0.15))
  }

  private async approvesTogether(project = this.project()): Promise<Step | null> {
    if (project.isDeleted) return null
    const { map } = await this.looksAt(project.id)
    const waiting = [...map].filter(([entry, { state, where }]) => /^(object|read)/.test(entry) && state !== 'approved' && where !== 'out').map(([entry]) => entry)
    if (waiting.length === 0) return null
    const entries: Array<{ entry: string; seen: Seen }> = []
    for (const entry of waiting) entries.push({ entry, seen: await this.opens(project, entry) })
    const body = { entries: entries.map(({ entry, seen }) => ({ ...keyInMap(entry), seen: seen.digest, revision: seen.revision })), note: '' }
    return this.step({ kind: 'together', project: project.id, who: this.who(...APPROVERS), entries }, 'POST', this.url(project.id, '/map/approvals'), body)
  }

  private addsReport(project = this.project(), about = Math.max(1, project.versions.length - (this.random.chance(0.15) ? 1 : 0)), failed = this.random.chance(0.4), hoursAgo = this.random.one([0, 0, 1, 24])): Step | null {
    const version = project.versions[about - 1]!
    // nobody can test a package in which something is missing
    if (NEEDED.some((entry) => !version.files.has(fileOf(entry)))) return null
    const files: PackageFiles = new Map([...version.files].map(([path, { text }]) => [path, new TextEncoder().encode(text)]))
    const at = this.world.now - hoursAgo * 3_600_000
    const who = this.who('editor', 'editor', 'admin', 'owner')
    return {
      op: { kind: 'report', project: project.id, who, about: keyOf(version), failed, at },
      send: async () => {
        const report = await reportOf(files, { at: new Date(at), ...(failed && { failed: ['small-refund'] }) })
        return r.m.w.call(A[who], 'POST', this.url(project.id, '/test-reports'), { content: Buffer.from(report).toString('base64') })
      },
    }
  }
  private allows(project: Project, report: string, who: Who): Step {
    const until = Date.parse(new Date(this.world.now + 20 * DAY).toISOString().slice(0, 10))
    return this.step({ kind: 'allow', project: project.id, who, report, until }, 'POST', this.url(project.id, `/test-reports/${report}/exceptions`), { rule: 'must_pass', words: 'The test is wrong.', until: new Date(until).toISOString().slice(0, 10) })
  }

  private asks(project = this.project(), forTests = this.random.chance(0.5), who = this.who(...(forTests ? (['admin', 'owner', 'second', 'editor'] as const) : (['editor', 'editor', 'editor', 'admin', 'viewer'] as const))), version = project.versions.length - (this.random.chance(0.1) ? 1 : 0)): Step {
    return this.step({ kind: 'ask', project: project.id, who, version: Math.max(1, version), forTests }, 'POST', this.url(project.id, '/releases'), { version: Math.max(1, version), words: 'A new title.', forTests })
  }

  private async releaseStep(release: Release, kind: 'approve' | 'refuse' | 'withdraw' | 'sign' | 'takeBack', who: Who): Promise<Step> {
    const url = this.url(release.project, `/releases/${release.id}/${kind === 'takeBack' ? 'take-back' : kind}`)
    const about = { project: release.project, release: release.id, who }
    if (kind === 'sign') return this.step({ kind, ...about, key: this.world.key }, 'POST', url, { keyId: this.world.key })
    if (kind !== 'approve') return this.step({ kind, ...about }, 'POST', url, kind === 'withdraw' ? undefined : { words: 'So be it.' })
    // the page of the release shows the report that the person read
    const report = (this.world.projects.get(release.project)!.isDeleted ? null : (await this.get(this.url(release.project, `/releases/${release.id}`), 'admin')).report?.id) ?? Bun.randomUUIDv7()
    if (!this.world.projects.get(release.project)!.isDeleted && isOpen(release) && release.key === keyOf(newest(this.world.projects.get(release.project)!))) this.looked(release.project)
    return this.step({ kind, ...about, report }, 'POST', url, { words: 'I read it.', report })
  }
  private async goesOn(): Promise<Step | null> {
    const { releases } = this.world
    if (releases.length === 0) return null
    const open = releases.filter(isOpen)
    const release = this.random.one(open.length > 0 && this.random.chance(0.8) ? open : releases)
    const next = release.state === 'asked' ? (['approve', 'approve', 'approve', 'refuse', 'withdraw', 'sign'] as const) : (['sign', 'sign', 'sign', 'refuse', 'withdraw', 'approve'] as const)
    return this.releaseStep(release, this.random.one(next), this.who('admin', 'admin', 'owner', 'owner', 'second', 'second', 'editor'))
  }
  /** What can go wrong with a release that is on its way: whoever wrote it approves it, or something changes after the approval and somebody signs without a look at the page. */
  private async goesWrong(release: Release): Promise<Step | null> {
    const project = this.world.projects.get(release.project)!
    if (release.state === 'asked') {
      const wrote = APPROVERS.filter((who) => writersOf(this.world, project, release).has(who))
      return wrote.length === 0 ? this.onward(project) : this.releaseStep(release, 'approve', this.who(...wrote))
    }
    const isSpoilt = (release.againOf === null && release.key !== keyOf(newest(project))) || missing(this.world, project, false, release.reportId, release).sure.length > 0
    if (this.random.chance(isSpoilt ? 0.8 : 0.1)) return this.releaseStep(release, 'sign', this.who(...APPROVERS))
    const testsAgain = (): Step | null => this.addsReport(project, project.versions.length, this.random.chance(0.8), 0)
    return this.random.one([testsAgain, testsAgain, () => this.setsDays(), () => this.edits(project)])()
  }
  /** The tests of a release run again, and somebody asks for one more signature with their report. */
  private async signsAgain(): Promise<Step | null> {
    const release = this.random.one([null, ...this.world.releases.filter(({ state, forTests }) => state === 'published' && !forTests), ...(this.random.chance(0.1) ? this.world.releases : [])])
    const project = release && this.world.projects.get(release.project)!
    if (!project || project.isDeleted) return null
    if (newestReport(project, release.key)?.id === release.reportId && release.key === keyOf(newest(project)) && this.random.chance(0.9)) return this.addsReport(project, project.versions.length, this.random.chance(0.2), 0)
    return this.again(release, this.who('editor', 'editor', 'admin', 'second', 'viewer'), this.random.chance(0.1) ? this.random.one([...project.reports.map(({ id }) => id), Bun.randomUUIDv7()]) : undefined)
  }
  private again(release: Release, who: Who, report = newestReport(this.world.projects.get(release.project)!, release.key)?.id ?? Bun.randomUUIDv7()): Step {
    return this.step({ kind: 'signAgain', project: release.project, release: release.id, who, report }, 'POST', this.url(release.project, `/releases/${release.id}/again`), { words: 'Another model.', report })
  }
  private async takesBack(): Promise<Step | null> {
    const published = this.world.releases.filter(({ state }) => state === 'published')
    return published.length === 0 ? null : this.releaseStep(this.random.one(published), 'takeBack', this.who('admin', 'owner', 'owner', 'editor'))
  }

  private setsKey(): Step {
    return this.step({ kind: 'key', who: this.who('owner', 'admin', 'editor'), instead: this.world.key }, 'POST', `/api/v1/orgs/${r.m.c.orgA.id}/studio/signing/key`, { heldBy: 'studio', name: `Key ${this.world.keys.size + 1}`, instead: this.world.key })
  }
  private setsDays(): Step {
    const days = this.random.one([null, 7, 30])
    return this.step({ kind: 'days', who: this.who('owner', 'admin'), days }, 'PATCH', `/api/v1/orgs/${r.m.c.orgA.id}/studio/signing`, { reportDays: days })
  }
  private removes(project = this.project()): Step {
    return this.step({ kind: 'remove', project: project.id, who: this.who('editor', 'owner') }, 'DELETE', this.url(project.id))
  }
  private bringsBack = (project: Project): Step => this.step({ kind: 'bringBack', project: project.id, who: 'editor' }, 'POST', this.url(project.id, '/bring-back'))

  /**
   * Somebody does what the page of the releases asks for next. `isHasty`: also somebody who wrote it themselves tries to approve it. Null: nobody can go on, because all who could approve wrote something.
   */
  private async onward(project = this.project(), isHasty = this.random.chance(0.3)): Promise<Step | null> {
    if (project.isDeleted) return this.bringsBack(project)
    const { map } = await this.looksAt(project.id)
    const page = await this.get(this.url(project.id, '/release'), 'admin')
    const wrote = new Set((page.editors.people as Array<{ person: { id: string } }>).map(({ person }) => this.nameOf(person.id)))
    const others = APPROVERS.filter((who) => !wrote.has(who))
    const open = this.world.releases.find((one) => one.project === project.id && !one.forTests && one.againOf === null && isOpen(one) && one.key === keyOf(newest(project)))
    const need = (page.needs as Array<{ code: string; ok: boolean }>).find(({ ok, code }) => !ok && code !== 'key')?.code
    if (open?.state === 'approved') {
      const { needs } = await this.get(this.url(project.id, `/releases/${open.id}`), 'admin')
      const [reason] = (needs as Array<{ code: string; reasons: Array<{ message: string }> }>).find(({ code }) => code === 'tests')!.reasons
      if (reason?.message.includes('withdraw the request and ask again')) return this.releaseStep(open, 'withdraw', this.who('editor', ...APPROVERS))
    }
    if (!need && open) return others.length === 0 ? null : this.releaseStep(open, open.state === 'asked' ? 'approve' : 'sign', open.state === 'asked' && !isHasty ? this.random.one(others) : this.who(...APPROVERS))
    switch (need) {
      case undefined: return this.asks(project, false, 'editor', project.versions.length)
      case 'check': case 'map': {
        const waits = [...map].find(([one, { where, state }]) => (where === 'package' ? state !== 'approved' : NEEDED.includes(one)))
        // whoever made the project from a copy without this file has to write it again
        if (!waits) return this.save(project, 'editor', project.versions.length, new Map(NEEDED.filter((one) => !map.has(one)).map((one) => [fileOf(one), this.first.get(fileOf(one))!])))
        const [entry, { where, owner, given }] = waits
        if (where === 'out') return this.decision(project, entry, 'bring_back', this.who(...APPROVERS))
        const owns = APPROVERS.find((who) => owner.value === `person:${A[who].email}`)
        return this.decision(project, entry, 'approve', owns && !given.includes(owns) ? owns : this.random.one(APPROVERS.filter((who) => !given.includes(who))))
      }
      case 'tests': {
        const report = newestReport(project)
        return report?.failed && report.until === null && others.length > 0 && this.random.chance(0.5) ? this.allows(project, report.id, this.random.one(others)) : this.addsReport(project, project.versions.length, false, 0)
      }
      case 'number': {
        const taken = new Set(this.world.releases.filter(({ state }) => state === 'published' || state === 'taken_back').map(({ number }) => number))
        const number = [...NUMBERS, ...Array.from({ length: 20 }, (_, at) => `3.${at}.0`)].find((one) => !taken.has(one))!
        return this.save(project, 'editor', project.versions.length, new Map([[HEAD, withTitle(HEAD, newest(project).files.get(HEAD)!.text, number)]]))
      }
      default: return null
    }
  }
  private nameOf = (userId: string): Who => (Object.keys(A) as Who[]).find((who) => A[who].userId === userId)!

  // ── one moment ─────────────────────────────────────────────────────────────

  private readonly texts = new Map<string, ReadonlyMap<string, string>>()
  /** The files of the versions that the model does not know yet, as they stand in the database. */
  private async readsTexts(): Promise<void> {
    for (const { id, versions } of this.world.projects.values()) {
      const [{ version }] = (await r.m.w.t.admin`select version from studio_projects where id = ${id}`) as [{ version: number }]
      for (let n = versions.length + 1; n <= version; n++) {
        const rows = (await r.m.w.t.admin`select path, content from studio_files where project_id = ${id} and from_version <= ${n} and (to_version is null or to_version > ${n})`) as Array<{ path: string; content: string }>
        this.texts.set(`${id} ${n}`, new Map(rows.map(({ path, content }) => [path, content])))
      }
    }
  }
  private async rows(): Promise<Array<{ id: string; who: string; action: string; target: string }>> {
    const rows = (await r.m.w.t.admin`select id, actor_id, action, target_id, details->>'reportId' as report from audit_events where org_id = ${r.m.c.orgA.id} and action like 'studio.%' and id::text > ${this.lastRow} order by id`) as Array<{ id: string; actor_id: string; action: string; target_id: string; report: string | null }>
    // of two reports, the one that came last counts
    return rows.map(({ id, actor_id: actor, action, target_id: target, report }) => ({ id, who: this.nameOf(actor) ?? actor, action: action.startsWith('studio.test_report.') ? `${action} ${report}` : action, target }))
  }

  /** These steps at the same moment. The answers have to be those of one order of them, and the audit log says which one it was. */
  private async does(steps: readonly Step[]): Promise<void> {
    const answers = await Promise.all(steps.map(async ({ op, send }) => ({ op, said: said(await send()) })))
    this.say(answers.map(({ op, said: one }) => `${this.words(op)}: ${one.ok ? 'done' : one.reason}`).join('\n      and '))
    await this.readsTexts()
    const found = await this.rows()
    this.lastRow = found.at(-1)?.id ?? this.lastRow
    const wrong: string[] = []
    for (const order of orders(answers)) {
      const rows: Array<{ who: string; action: string; target: string }> = []
      let world: World | null = this.world
      for (const { op, said: one } of order) {
        const next = follows(world, op, one, (project, version) => this.texts.get(`${project} ${version}`) ?? new Map())
        if (typeof next === 'string') { wrong.push(`${this.words(op)}: ${next}`); world = null; break }
        rows.push(...next.rows.map((action) => ({ who: op.who, action, target: 'project' in op ? op.project : r.m.c.orgA.id })))
        ;({ world } = next)
      }
      if (!world) continue
      // two requests of one person at the same moment: their ids say which one was first
      const ids = world.releases.map(({ id }) => id)
      if (JSON.stringify(ids) !== JSON.stringify(ids.toSorted())) { wrong.push('the ids of the releases say another order'); continue }
      const inProject = (all: typeof rows): string => JSON.stringify([...Map.groupBy(all, ({ target }) => target)].map(([target, of]) => [target, of.map(({ who, action }) => [who, action])]).sort())
      if (inProject(rows) !== inProject(found)) { wrong.push(`the audit log says ${inProject(found)}, and it is ${inProject(rows)}`); continue }
      this.world = world
      return this.isRight()
    }
    throw new Error(`${steps.length > 1 ? 'No order of these steps gives these answers' : 'This cannot be'}:\n    ${[...new Set(wrong)].join('\n    ')}`)
  }
  private words(op: Op): string {
    const { kind, who, ...rest } = op
    const more = Object.entries(rest).filter(([name]) => !['project', 'seen'].includes(name)).map(([name, value]) => `${name} ${value instanceof Map ? [...value].map(([path, text]) => `${path} (${text === null ? 'gone' : JSON.stringify(Object.values(linesOf(path, text)))})`).join(', ') : name === 'entries' ? (value as Array<{ entry: string }>).map(({ entry }) => entry).join(', ') : String(value).slice(-24)}`)
    const nth = 'project' in op && this.world.projects.size > 1 ? ` in project ${[...this.world.projects.keys()].indexOf(op.project) + 1}` : ''
    return `${who}: ${kind}${nth}${more.length > 0 ? `, ${more.join(', ')}` : ''}`
  }

  // ── what has to be true now ────────────────────────────────────────────────

  /** The files byte by byte, the releases, and each file that was signed now. */
  private async isRight(): Promise<void> {
    for (const project of this.world.projects.values()) {
      for (const [at, { files }] of project.versions.entries()) {
        const texts = this.texts.get(`${project.id} ${at + 1}`)
        if (!texts) continue
        expect([...texts].sort()).toEqual([...files].map(([path, { text }]) => [path, text] as [string, string]).sort())
        expect(await restOf(texts)).toEqual(await restOf(new Map([...this.first].filter(([path]) => texts.has(path)))))
      }
      if (project.isDeleted) continue
      const { releases } = await this.get(this.url(project.id, '/releases'))
      const model = this.world.releases.filter((one) => one.project === project.id).toReversed()
      expect(releases.map(({ id, state, isOutdated, version, projectVersion, againOf = null, replacedBy = null }: any) => [id, state, isOutdated, version, projectVersion, againOf, replacedBy])).toEqual(model.map((one) => [
        one.id, one.state, isOpen(one) && one.againOf === null && one.key !== keyOf(newest(project)), one.number, one.of, one.againOf, (one.state === 'replaced' && model.find(({ againOf, signedWith }) => againOf === one.id && signedWith !== null)?.id) || null,
      ]))
      // one signature of a number counts
      const counts = model.filter(({ state, forTests }) => state === 'published' && !forTests).map((one) => one.number)
      expect(counts).toEqual([...new Set(counts)])
    }
    this.texts.clear()
    for (const release of this.world.releases) if (release.state === 'published' && !this.signed.has(release.id)) await this.isSigned(release)
  }

  /** What was signed, at somebody who has nothing but the file and the public key. */
  private async isSigned(release: Release): Promise<void> {
    if (this.world.projects.get(release.project)!.isDeleted) return
    const archive = await r.file(release.project, release.id, A.viewer)
    this.signed.set(release.id, archive)
    const read = await verifyRelease(archive, { keys: [{ name: 'Acme', public_key: this.world.keys.get(release.signedWith!)!, state: 'active' }], now: new Date(this.world.now), test_report: release.forTests ? 'optional' : 'required' })
    if (!read.ok) throw new Error(`Nobody takes the signed file: ${read.message}`)
    const files = new Map([...this.world.projects.get(release.project)!.versions[release.of - 1]!.files].map(([path, { text }]) => [path, new TextEncoder().encode(text)] as const))
    const digest = await digestPackage(files)
    expect(read.statement).toMatchObject({ name: this.name, version: release.number, digest: digest.ok && digest.digest, released_by: `person:${A[release.forTests ? release.asked : release.reviewed!].email}` })
    const unpacked = unpackPackage(archive)
    expect(unpacked.ok && [...unpacked.files].map(([path, bytes]) => [path, new TextDecoder().decode(bytes)]).sort()).toEqual([...files].map(([path, bytes]) => [path, new TextDecoder().decode(bytes)]).sort())
    if (release.forTests) return expect(read.report ?? null).toBeNull()
    expect(await checkReport({ report: read.report!, package: read.package.model, digest: read.statement.digest, models: { main: 'made-up' }, now: new Date(this.world.now) })).toMatchObject({ ok: true })
  }

  /** The map and the page of the releases, as somebody opens them. */
  private async looksAt(id: string): Promise<Project> {
    const project = this.looked(id)
    const { entries } = await this.get(this.url(id, '/map?state=all&limit=100'))
    const { entries: out } = await this.get(this.url(id, '/map?state=removed&limit=100'))
    const model = [...project.map].map(([entry, one]) => [entry, one.where === 'out' ? 'removed' : one.state, one.title.value, one.owner.value, one.where === 'package', one.revision])
    expect([...entries, ...out].map((one: any) => [`${one.kind}/${one.id}`, one.state, one.title, one.owner, one.inPackage, one.revision]).sort()).toEqual(model.sort())

    const who = this.random.one(Object.keys(A) as Who[])
    const page = await this.get(this.url(id, '/release'), who)
    const wrote = new Set<Who>((page.editors.people as Array<{ person: { id: string } }>).map(({ person }) => this.nameOf(person.id)))
    // whoever wrote something is named, and nobody who never did
    expect([...writersOf(this.world, project)].filter((one) => !wrote.has(one))).toEqual([])
    expect([...wrote].filter((one) => !project.touched.has(one))).toEqual([])
    const isApproved = this.world.releases.some((one) => one.project === id && one.state === 'approved' && !one.forTests && one.againOf === null && one.key === keyOf(newest(project)))
    const nobodyElse = !isApproved && APPROVERS.every((one) => wrote.has(one)) ? ['second_person'] : []
    const codes = (needs: Array<{ ok: boolean; code: string }>): string[] => needs.filter(({ ok }) => !ok).map(({ code }) => code)
    const { sure } = missing(this.world, project, false)
    // the tests of what is published can run again. Whoever wrote it allows nothing for them, and the page says that it can be signed again
    const released = this.world.releases.find((one) => one.project === id && one.state === 'published' && !one.forTests && one.key === keyOf(newest(project)))
    const wroteIt = released ? writersOf(this.world, project, { of: released.of, againOf: released.id }) : wrote
    if (released && APPROVERS.includes(who) && !project.touched.has(who)) expect(page.may.allow).toBe(true)
    expect(page.needs.find(({ code }: { code: string }) => code === 'number').again ?? null).toBe(signableAgain(this.world, project)?.id ?? null)
    expect({
      version: page.version, needs: codes(page.needs), needsForTests: codes(page.needsForTests), before: page.before?.id ?? null, report: page.report?.id ?? null, open: page.open.map((one: any) => one.id).sort(), may: page.may,
    }).toEqual({
      version: project.versions.length, needs: [...sure.filter((code) => code !== 'second_person'), ...nobodyElse], needsForTests: missing(this.world, project, true).sure, before: beforeOf(this.world, project)?.id ?? null, report: newestReport(project)?.id ?? null,
      open: this.world.releases.filter((one) => one.project === id && isOpen(one)).map((one) => one.id).sort(),
      may: { ask: who !== 'viewer', addReport: who !== 'viewer', askForTests: APPROVERS.includes(who), allow: APPROVERS.includes(who) && !wroteIt.has(who) && (!released || page.may.allow) },
    })
    return project
  }

  // ── the whole order ────────────────────────────────────────────────────────

  async goesOnFor(steps: number): Promise<void> {
    for (let n = 0; n < steps; n++) {
      const waiting = this.world.releases.find((one) => isOpen(one) && !one.forTests && !this.world.projects.get(one.project)!.isDeleted)
      // nobody can bring back a project that was deleted 30 days ago (projects/__tests__/purge.integration.ts), and this story goes on with it
      const isGone = [...this.world.projects.values()].some(({ isDeleted }) => isDeleted)
      const later = this.random.chance(waiting?.state === 'approved' ? 0.15 : 0.04) ? this.random.one([20 * 60_000, 20 * 60_000, 10 * DAY, isGone ? 10 * DAY : 40 * DAY]) : 8_000
      r.m.w.clock.now += later
      this.world = { ...this.world, now: r.m.w.clock.now }
      // after days nobody is signed in any more. After 20 minutes they still are, but they cannot approve anything
      if (later >= DAY || (this.random.chance(0.3) && Object.values(this.world.signedIn).some((at) => at < this.world.now - 10 * 60_000))) await this.signIn()
      if (this.world.projects.size === 1 && this.random.chance(0.03)) {
        // somebody goes on with a copy of what stands there now, under the same name
        const [original] = this.world.projects.values()
        await this.makes('second', new Map([...newest(original!).files].map(([path, { text }]) => [path, text])))
        this.lastRow = (await this.rows()).at(-1)?.id ?? this.lastRow
      }
      const steps: Step[] = []
      for (let count = this.random.one([1, 1, 1, 2, 3]); count > 0; count--) {
        const step = waiting && this.random.chance(0.5) ? await this.goesWrong(waiting) : await this.random.one(this.deeds)()
        if (step) steps.push(step)
      }
      const [gone] = [...this.world.projects.values()].filter(({ isDeleted }) => isDeleted)
      if (gone && !steps.some(({ op }) => op.kind === 'bringBack')) steps.push(this.bringsBack(gone))
      if (steps.length > 0) await this.does(steps)
      if (this.random.chance(0.4)) for (const project of this.world.projects.values()) if (!project.isDeleted) await this.looksAt(project.id)
    }
  }

  /** People do only what the page asks for, until the newest files have such a release. False: nobody is left who could approve it. */
  private async comesTo(id: string, state: 'approved' | 'published'): Promise<boolean> {
    const isThere = (): boolean => this.world.releases.some((one) => one.project === id && one.state === state && one.key === keyOf(newest(this.world.projects.get(id)!)))
    for (let n = 0; !isThere(); n++) {
      if (n === 40) throw new Error(`After 40 steps that the page asked for, no release is ${state}.`)
      r.m.w.clock.now += 8_000
      this.world = { ...this.world, now: r.m.w.clock.now }
      const next = await this.onward(this.world.projects.get(id)!, false)
      if (!next) return false
      await this.does([next])
    }
    return true
  }

  /** Somebody waits for one more signature: whoever wrote nothing in that version approves it, and it is signed, however far the project went on. */
  private async finishes(id: string): Promise<void> {
    const now = (): Release => this.world.releases.find((one) => one.id === id)!
    const project = this.world.projects.get(now().project)!
    const wrote = writersOf(this.world, project, now())
    const others = APPROVERS.filter((who) => !wrote.has(who))
    if (missing(this.world, look(project), false, now().reportId, now()).sure.length > 0 || others.length === 0) return
    if (now().state === 'asked') await this.does([await this.releaseStep(now(), 'approve', this.random.one(others))])
    await this.does([await this.releaseStep(now(), 'sign', this.who(...APPROVERS))])
    expect(now().state).toBe('published')
  }

  /** Nobody is stuck: whoever does what the page asks for gets a release, for tests when everybody who may approve has written something. */
  async ends(): Promise<void> {
    await this.signIn()
    for (const { id } of this.world.releases.filter((one) => one.againOf !== null && isOpen(one))) await this.finishes(id)
    for (const id of this.world.projects.keys()) {
      if (!await this.comesTo(id, 'published')) this.say('nobody is left who could approve it')
      const { files } = StudioPackage.parse(await this.get(this.url(id, `/versions/${this.world.projects.get(id)!.versions.length}/package`)))
      expect(files.map(({ path, content }) => [path, content]).sort()).toEqual([...newest(this.world.projects.get(id)!).files].map(([path, { text }]) => [path, text]).sort())
    }
    // a file stays what it was, and a number means one set of files
    for (const [id, archive] of this.signed) expect(Buffer.from(await r.file(this.world.releases.find((one) => one.id === id)!.project, id, A.viewer)).equals(Buffer.from(archive))).toBe(true)
    const numbers = (await r.m.w.t.admin`select version, count(distinct digest)::int as n from studio_releases where package = ${this.name} and state in ('published', 'taken_back') group by version`) as Array<{ version: string; n: number }>
    expect(numbers.filter(({ n }) => n > 1)).toEqual([])
  }
  get released(): number { return this.signed.size }
  /** How many of them were one more signature of the same files. */
  get signedAgain(): number { return this.world.releases.filter(({ againOf, signedWith }) => againOf !== null && signedWith !== null).length }
}

test('whatever people do in Studio at the same moment, nothing is lost and nothing is released that nobody else approved', async () => {
  let [released, again] = [0, 0]
  for (let seed = FIRST; seed <= LAST; seed++) {
    const story = new Story(randomOf(seed), `any-${seed}-${Date.now().toString(36)}`)
    try {
      await story.begin(STARTS[seed % STARTS.length]!)
      await story.goesOnFor(STEPS)
      await story.ends()
    } catch (error) {
      throw new Error(`ANY_ORDER=${seed}: ${(error as Error).message}\n${story.told.map((line, at) => `  ${at + 1}. ${line}`).join('\n')}`, { cause: error })
    }
    released += story.released
    again += story.signedAgain
    if (process.env.TOLD) await Bun.write(`/tmp/o/told-${seed}.txt`, story.told.join('\n'))
    if (process.env.ANY_ORDER) console.info(`${seed}: ${story.told.length} steps, ${story.released} releases, ${story.signedAgain} of them again`)
  }
  // otherwise nothing of this was tested. In one order alone it can be that all who may approve have written something
  if (LAST > FIRST) expect(released).toBeGreaterThan(0)
  if (LAST - FIRST >= STARTS.length - 1) expect(again).toBeGreaterThan(0)
})
