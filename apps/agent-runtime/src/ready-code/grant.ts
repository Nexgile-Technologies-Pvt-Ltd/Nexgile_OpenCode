/** Makes sure that a key for one example (TLK-3) can do what the example does, before it is made: a key that is refused at its first call would only be found out by somebody else. */
import { addAreaEvent } from '@nexgile/agent-runtime/record'
import { type AreaTx, changeOffer, getOffer, getServed, listOfferCallers, lockOffers, MAY_OF, OVER_A2A, type ProgramGrant, setOfferCallers } from '@nexgile/agent-runtime/store'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { hasFeature } from '../features.ts'
import type { PersonCaller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { MAY_START, rolesOf } from '../runs/may-see.ts'
import type { Runtime } from '../runtime.ts'

const wrong = (field: string, message: string, words: string): HttpError => new HttpError('bad_request', words, { fields: [{ field: `program.${field}`, message }] })
/** Whoever has one of these roles may use a start or talk with an agent that is open to it. */
const isOpenTo = (roles: ReadonlySet<string>, openTo: readonly string[] = []): boolean => openTo.some((role) => roles.has(role.replace(/^role:/, '')))

/** The first start by hand that is for this person. */
export const startByHand = (roles: ReadonlySet<string>, pkg: AgentPackage, workflow: string): string | undefined =>
  pkg.workflows[workflow]!.triggers.find((one) => one.kind === 'manual' && (MAY_START.some((role) => roles.has(role)) || isOpenTo(roles, one.open_to)))?.id
export const mayStart = (roles: ReadonlySet<string>, pkg: AgentPackage, workflow: string): boolean => startByHand(roles, pkg, workflow) !== undefined
export const mayTalk = (roles: ReadonlySet<string>, pkg: AgentPackage, agent: string): boolean => isOpenTo(roles, pkg.agents[agent]!.chat?.open_to)
export const startsByProgram = (pkg: AgentPackage, workflow: string): boolean => pkg.workflows[workflow]!.triggers.some(({ kind }) => kind === 'api')

/** Throws when the area does not have it, or when the example could not run with it. `person`: whoever makes the key. */
export async function checkGrant(runtime: Runtime, area: string, { package: name, kind, name: id, may }: ProgramGrant, person: PersonCaller): Promise<void> {
  // another copy of the Runtime may have turned the part on a moment ago
  await runtime.areaSettings.look()
  const has = (feature: Parameters<typeof hasFeature>[2]): boolean => hasFeature(runtime.settings, area, feature)
  if (!has('programs')) throw new HttpError('bad_request', 'The part "programs" is off in this area, so there is no such key.', { fields: [{ field: 'role', message: 'needs the part programs' }] })
  const strange = may.filter((one) => !(MAY_OF[kind] as readonly string[]).includes(one))
  if (strange.length > 0) throw wrong('may', `has "${strange[0]}", which is not one of ${MAY_OF[kind].join(', ')}`, `A key for ${kind === 'agent' ? 'an agent' : 'a workflow'} cannot do this.`)
  if (may.includes('files') && !may.includes('start')) throw wrong('may', 'has "files" without "start"', 'A file is handed in to begin a run with, so a key that hands in files also starts.')
  if (may.includes('files') && !has('files')) throw wrong('may', 'needs the part files', 'The part "files" is off in this area, so nobody hands in a file here.')
  const pkg = await runtime.releases.active(area, name)
  if (!pkg) throw wrong('package', 'is no package with an active release', 'This package has no active release in this area.')
  const roles = rolesOf(person, area)
  if (kind === 'agent') {
    if (!Object.hasOwn(pkg.agents, id) || !pkg.agents[id]!.chat || !has('chat')) throw wrong('name', 'is no agent of this package with which people talk', 'Nobody talks with this agent here. A key can be made for the workflow in which it works.')
    if (!mayTalk(roles, pkg, id)) throw wrong('name', 'is not open to you', 'The key speaks in your name, and you may not talk with this agent. Somebody who may talk with it makes the key.')
  } else {
    if (!Object.hasOwn(pkg.workflows, id)) throw wrong('name', 'is no workflow of this package', 'The active release of this package has no such workflow.')
    if (may.some((one) => one === 'start' || one === 'ask' || one === 'tool') && !startsByProgram(pkg, id)) {
      throw wrong('may', 'needs a start of the kind "api"', 'No start of this workflow is for programs. A key that speaks in your name can ask for it: "answer".')
    }
    if (may.includes('answer') && !startsByProgram(pkg, id) && !mayStart(roles, pkg, id)) throw wrong('name', 'is not open to you', 'The key speaks in your name, and you may not start this workflow. Somebody who may start it makes the key.')
  }
  if (may.some((one) => OVER_A2A.includes(one)) && !has('a2a')) throw wrong('may', 'needs the part a2a', 'The part "a2a" is off in this area, so nobody asks over this protocol here.')
}

/** Puts a new key on the list of those that may ask, when it goes over A2A. Whether others can ask at all, an administrator says before, on the page "Connections". */
export async function letAsk(tx: AreaTx, { clock }: Pick<Runtime, 'clock'>, { key, grant, by }: { key: { id: string; name: string }; grant: ProgramGrant; by: { kind: 'person'; id: string } }): Promise<void> {
  if (!grant.may.some((one) => OVER_A2A.includes(one))) return
  await lockOffers(tx)
  const row = await getOffer(tx, grant, { hold: true })
  if (!row?.isOn || !(await getServed(tx)).isOn) throw new HttpError('conflict', 'Nobody outside can ask for this yet. An administrator opens it first, under "Connections".', { reason: 'not_open_for_others' })
  const at = clock.now()
  const before = (await listOfferCallers(tx, at)).filter(({ address }) => address === row.address).map((one) => one.key).sort()
  const callers = [...before, key.id].sort()
  await changeOffer(tx, row.address, { isOn: true, by: by.id, at })
  await setOfferCallers(tx, row.address, callers)
  await addAreaEvent(tx, clock, {
    type: 'asked.changed', v: 1, actor: by,
    details: { address: row.address, kind: row.kind, package: row.package, name: row.name, on: true, callers, before: { on: true, callers: before }, reason: `The key "${key.name}" was made for it.` },
  })
}
