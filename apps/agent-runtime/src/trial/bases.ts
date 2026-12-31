/**
 * The knowledge bases of a release in a trial (#2087). Nobody has a base of the company there, so the trial makes one with the documents of the package that its connection names
 * (`test_documents`), approved and open to everybody. People can look at it, ask it and put documents of their own into it, as in every Runtime.
 *
 * - A release that is sent later brings its own documents, as it brings what its made-up systems hold. A base that somebody has changed in the trial stays as that one left it.
 */
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { examplesOf } from '@nexgile/agent-spec/trial'
import { fillBase } from '@nexgile/agent-runtime/knowledge-bases'
import { addAreaEvent } from '@nexgile/agent-runtime/record'
import { deleteBase, getBase, listSources, type Store } from '@nexgile/agent-runtime/store'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { basesOf } from '../package-tests/bases.ts'
import { TRIAL_AREA } from './settings.ts'

/** Whoever can open the trial has both. */
const EVERYBODY = ['builder', 'approver']
const BY = 'trial'
const YEAR_MS = 365 * 86_400_000
const actor = { kind: 'system' as const }

/** Answers the names of the connections that lead to one. */
export async function makeBases({ store, clock }: { store: Store; clock: Clock }, pkg: AgentPackage): Promise<string[]> {
  const { connections = {} } = pkg.connections ?? {}
  const bases = basesOf(pkg, examplesOf(pkg))
  if (bases.length === 0) return []
  await store.inArea(TRIAL_AREA, async (tx) => {
    for (const { id, labels, documents, connections: names } of bases) {
      const before = await getBase(tx, id, { holds: true })
      if (before) {
        const isAsMade = before.madeBy.kind === 'system' && before.madeBy.id === BY && before.latest === before.startsAfter + 1
        if (!isAsMade || (await listSources(tx, id)).length > 0) continue
        await deleteBase(tx, before, clock.now())
        // the numbers of the new one go on after it, so what a run has read stays another version
        await addAreaEvent(tx, clock, { type: 'base.deleted', v: 1, actor, details: { base: id, version: before.latest } })
      }
      const at = clock.now()
      // the title of a connection that names several bases is the one of none of them
      const title = names.map((name) => connections[name]).find((one) => one?.base !== undefined && one.title !== undefined)?.title ?? id
      const settings = { title, about: `Made for this trial from documents of “${pkg.manifest.title}”.`, owner: EVERYBODY[0]!, editors: EVERYBODY, searchers: EVERYBODY, agents: ['*'], writers: [pkg.manifest.name], labels, needsApproval: true, forTests: true, keepDays: 365 }
      await fillBase(tx, { ...settings, id, documents, by: BY, until: new Date(at.getTime() + YEAR_MS).toISOString().slice(0, 10) }, at)
      const { title: _title, about: _about, ...said } = settings
      await addAreaEvent(tx, clock, { type: 'base.made', v: 1, actor, details: { base: id, ...said } })
    }
  }, 'trial.bases')
  return bases.flatMap(({ connections: names }) => names)
}
