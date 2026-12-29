/** Writes down what begins with the files of a draft: a release that nobody signed, the made-up people, and in the same transaction the case and its run. */
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { type BudgetDesk, OverBudget, toldOf } from '../budgets/index.ts'
import { type PlayedPerson, TESTERS } from '../people/index.ts'
import { connectionsOf } from '../releases/index.ts'
import { folderOf } from '../releases/releases.ts'
import { addRelease, type AreaTx, findReleaseByDigest, putPerson, sha256, type Store } from '../store/index.ts'
import { OrderFailed } from '../studio-link/orders.ts'

/** Who answers what a try asks. */
const TESTER_PEOPLE = TESTERS.map((id, index) => ({ id, name: `Tester ${index + 1}`, email: null }))

export interface Draft {
  pkg: AgentPackage
  archive: Uint8Array
  /** `draftDigest` */
  digest: string
  version: string
  format: string
}

export interface DraftWrites {
  store: Store
  /** Left out: no area has a budget. */
  budgets?: BudgetDesk
}

/** `work` gets the number of the release. When it finds that a budget is used up (`OverBudget`), nothing of the try stays. */
export async function writeWithDraft(
  { store, budgets }: DraftWrites, { areaId, runId, draft, people = [], at }: { areaId: string; runId: string; draft: Draft; /** Beside the testers. */ people?: readonly PlayedPerson[]; at: Date }, work: (tx: AreaTx, releaseId: string) => Promise<void>,
): Promise<void> {
  const { pkg, archive, digest, version, format } = draft
  const there = await budgets?.ready(areaId)
  const sum = sha256(archive)
  await store.asAdministrator(async (tx) => {
    for (const { id, name, email } of [...TESTER_PEOPLE, ...people]) await putPerson(tx, { id, issuer: 'nexgile', subject: id, email, name, at })
  }, 'tries.testers')
  const known = await store.inArea(areaId, (tx) => findReleaseByDigest(tx, digest), 'tries.draft')
  const releaseId = known?.id ?? Bun.randomUUIDv7()
  // the same draft can come as other bytes, from a Studio that packs in another way
  if (!known) await store.objects.put(folderOf(areaId, releaseId) + sum, archive)
  const used = await store.inArea(areaId, async (tx: AreaTx) => {
    const added = await addRelease(tx, {
      id: releaseId, package: pkg.manifest.name, version: `${version}+draft.${digest.slice(0, 16)}`, digest, format, signer: 'draft', signedAt: at, statement: {}, archive: { digest: sum, size: archive.length },
      needsConnections: connectionsOf(pkg), keyIds: [], installedBy: 'studio', installedAt: at, isDraft: true,
    })
    const release = added.isAdded ? releaseId : added.there.id
    await work(tx, release)
    return release
  }, 'tries.begin').catch(async (error: unknown) => {
    if (!(error instanceof OverBudget || error instanceof OrderFailed)) throw error
    if (!known) await store.objects.deleteUnder(folderOf(areaId, releaseId))
    await store.objects.deleteUnder(`${areaId}/runs/${runId}/`)
    if (error instanceof OrderFailed) throw error
    await budgets!.noteRefused(areaId, error.stop)
    throw new OrderFailed('could_not_run', toldOf(error.stop, { timeZone: there!.timeZone, does: 'refused' }).message)
  })
  if (used !== releaseId) await store.objects.deleteUnder(folderOf(areaId, releaseId))
}
