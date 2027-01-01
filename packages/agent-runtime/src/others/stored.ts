import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { connectionsChanged, type PersonNeed, personNeedOf } from '@nexgile/agent-spec/changes'
import { askedWorkflowId, callsFrom } from '@nexgile/agent-spec/others'
import type { OthersOfRun, RunStart } from '../interpreter/index.ts'
import { type AreaTx, findReleasesOf, getRelease, getRun, listReleasesToUse, listRunReleases, type OtherUse, type Store } from '../store/index.ts'
import { type Chosen, chooseOthers } from './choose.ts'

export interface StoredOthersOptions {
  store: Store
  releases: {
    open(areaId: string, digest: string): Promise<AgentPackage>
    load(areaId: string, digest: string): Promise<AgentPackage | null>
  }
}

/** The release that was chosen for a call. Null: there is none. */
type OpenedOther = (call: { package: string; release: string }) => AgentPackage | null

export class StoredOthers implements OthersOfRun {
  constructor(private readonly options: StoredOthersOptions) {}

  async choose({ scope: { areaId, releaseDigest, runId }, workflow, repeats }: RunStart): Promise<Chosen | null> {
    const { store, releases } = this.options
    const pkg = await releases.open(areaId, releaseDigest)
    if (!Object.hasOwn(pkg.workflows, workflow) || callsFrom(pkg, { kind: 'workflow', id: workflow }).length === 0) return null
    const [there, before] = await store.inArea(areaId, async (tx) => [await listRunReleases(tx, runId), repeats ? await usesBefore(tx, repeats.runId, releaseDigest) : []] as const, 'others.before')
    return chooseOthers({ pkg, kind: 'workflow', id: workflow }, {
      // begun once already, before a stop of the program: what was chosen then stands
      before: there.length > 0 ? there : before,
      releasesOf: (packages) => store.inArea(areaId, (tx) => listReleasesToUse(tx, packages), 'others.releases'),
      open: (digest) => releases.load(areaId, digest),
    })
  }

  /** The releases that a run of this workflow would use if it began now, opened: for what it may cost at most. */
  async now(areaId: string, pkg: AgentPackage, workflow: string): Promise<OpenedOther> {
    const { store, releases } = this.options
    const { uses } = await chooseOthers({ pkg, kind: 'workflow', id: workflow }, { releasesOf: (packages) => store.inArea(areaId, (tx) => listReleasesToUse(tx, packages), 'others.releases'), open: (digest) => releases.load(areaId, digest) })
    return this.opened(areaId, uses)
  }

  /** The same for what was chosen already. */
  async opened(areaId: string, uses: readonly OtherUse[]): Promise<OpenedOther> {
    const found = new Map<string, AgentPackage | null>()
    for (const { package: name, range, release } of uses) found.set(`${name} ${range}`, release && (await this.options.releases.load(areaId, release.digest)))
    return ({ package: name, release: range }) => found.get(`${name} ${range}`) ?? null
  }

  /** This workflow, and those of other packages that a run of it would call if it began now. */
  private async onTheWay(areaId: string, pkg: AgentPackage, workflow: string): Promise<Array<{ pkg: AgentPackage; workflow: string }>> {
    const way = [{ pkg, workflow }]
    if (callsFrom(pkg, { kind: 'workflow', id: workflow }).length === 0) return way
    const other = await this.now(areaId, pkg, workflow)
    const seen = new Set<string>()
    const look = (from: AgentPackage, id: string): void => {
      for (const call of callsFrom(from, { kind: 'workflow', id })) {
        const [there, flow] = [other(call), call.kind === 'workflow' ? call.id : askedWorkflowId(call.id)]
        const key = `${call.package} ${call.release} ${flow}`
        if (!there || seen.has(key)) continue
        seen.add(key)
        way.push({ pkg: there, workflow: flow })
        look(there, flow)
      }
    }
    look(pkg, workflow)
    return way
  }

  /** Through which connections a run of this workflow could change something if it began now, by the names that each package has for them. */
  async changedBy(areaId: string, pkg: AgentPackage, workflow: string): Promise<Array<{ package: string; connection: string }>> {
    return (await this.onTheWay(areaId, pkg, workflow)).flatMap((one) => [...connectionsChanged(one.pkg, { part: 'workflows', id: one.workflow })].map((connection) => ({ package: one.pkg.manifest.name, connection })))
  }

  /** Why a run of this workflow would have to work for somebody if it began now, also in what it calls of other packages: a person who begins it goes with it there. */
  async personNeed(areaId: string, pkg: AgentPackage, workflow: string): Promise<PersonNeed | null> {
    const needs = (await this.onTheWay(areaId, pkg, workflow)).map((one) => personNeedOf(one.pkg, one.workflow))
    const known = needs.filter((need) => need !== null)
    if (known.length === 0) return null
    const [questions, named] = [known.flatMap((need) => need.questions ?? []), known.flatMap((need) => need.named ?? [])]
    return { connections: once(known.flatMap((need) => need.connections)), limits: once(known.flatMap((need) => need.limits)), ...(questions.length > 0 && { questions: once(questions) }), ...(named.length > 0 && { named: once(named) }) }
  }
}

/** Two packages can have the same connection, and each its own name for it. */
const once = (named: ReadonlyArray<{ id: string; title: string }>): Array<{ id: string; title: string }> => [...new Map(named.map((one) => [`${one.id} ${one.title}`, one])).values()]

/** What an earlier run on the same release has taken, without what nobody trusts any more. */
async function usesBefore(tx: AreaTx, runId: string, releaseDigest: string): Promise<OtherUse[]> {
  const run = await getRun(tx, runId)
  if (!run || (await getRelease(tx, run.releaseId))?.digest !== releaseDigest) return []
  const uses = await listRunReleases(tx, runId)
  const states = new Map((await findReleasesOf(tx, uses.flatMap(({ release }) => (release ? [release.digest] : [])))).map(({ digest, state }) => [digest, state]))
  return uses.filter(({ release }) => release && states.get(release.digest) === 'installed')
}
