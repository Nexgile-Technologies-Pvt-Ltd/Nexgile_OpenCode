/**
 * **Undo** of a press on many pages (BIG-3): each page that nobody touched since goes for good, its name is free again, and its card waits
 * where it waited before; so nothing of it is lost. A page that somebody works with (places.ts), or that a page which stays goes under, stays
 * and says why. The last one made goes first, each in a transaction of its own that also says so in the row of the page.
 */
import type { OrgTx } from '@nexgile/db'
import type { PageStaysReason } from '@nexgile/platform-client'
import { isApiError } from '../../http/errors.ts'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { pageTakenBack } from '../agent-chat/service.ts'
import { forgetApis } from '../api-callers/store.ts'
import { deleteFolder } from '../folders/service.ts'
import { deleteProjectDoc, updateProjectDoc } from '../project-docs.ts'
import { forgetNoticesOf } from '../purged-notices.ts'
import { recoveryDocumentTakenBack } from '../recovery/work-store.ts'
import { deleteSpec, getProject, type SpecsChangeActor } from '../store.ts'
import { pageLeftDocument } from '../depth/check-store.ts'
import { takeChangeBack } from './changes.ts'
import type { PageTakesEnv } from './env.ts'
import { pageInUse } from './places.ts'
import { holdPage, nextPage, pageBack, readTake, setTakeState, type TakePageRow, type TakeRow } from './store.ts'
import { whenBack, type Work } from './take.ts'

const SLICE_MS = 40_000

/** Goes on with taking a press back. `more`: something is left for the next job. */
export async function goOnTakingBack(env: PageTakesEnv, work: Work): Promise<'over' | 'more'> {
  const { db, now } = env.chat
  const until = Date.now() + SLICE_MS
  const take = await whenBack(() => db.withOrg(work.orgId, (tx) => readTake(tx, work.takeId), { name: 'specs.page_takes.undo_begin' }))
  if (!take || take.state !== 'undoing') return 'over'
  const userId = take.takenBy
  for (;;) {
    const page = userId === null ? null : await whenBack(() => db.withOrg(work.orgId, (tx) => nextPage(tx, take.id, 'taken'), { name: 'specs.page_takes.undo_next' }))
    if (!page) break
    if (work.signal?.aborted || Date.now() > until) return 'more'
    await whenBack(() => takeOneBack(env, work.orgId, { ...take, takenBy: userId! }, page))
  }
  await whenBack(() =>
    db.withOrg(
      work.orgId,
      async (tx) => {
        const last = await readTake(tx, take.id, { lock: true })
        if (last?.state === 'undoing') await setTakeState(tx, take.id, 'undone', new Date(now()))
      },
      { name: 'specs.page_takes.undo_end' },
    ),
  )
  return 'over'
}

async function takeOneBack(env: PageTakesEnv, orgId: string, take: TakeRow & { takenBy: string }, page: TakePageRow): Promise<void> {
  const { db, now, logger, checkSpecs } = env.chat
  const actor: SpecsChangeActor = { userId: take.takenBy, source: 'person' }
  try {
    if (page.isChange) return await takeChangeBack(env, orgId, take, page)
    await db.withOrg(
      orgId,
      async (tx) => {
        // the answer first, as whoever takes a page over holds them
        if (page.messageId) await tx.named('specs.page_takes.hold_answer')`select 1 from spec_agent_chat_messages where org_id = ${tx.orgId} and id = ${page.messageId} for no key update`
        if (!(await holdPage(tx, page.id, 'taken'))) return
        await checkSpecs(tx, actor, 'spec.create', { projectId: take.projectId })
        // the project before its pages, as whoever moves or deletes one of them
        await getProject(tx, take.projectId, { forUpdate: true })
        const at = new Date(now())
        const stays = await whyItStays(tx, take.projectId, page)
        if (stays.length === 0) await remove(env, tx, take, page, actor)
        await pageBack(tx, page, stays, at)
      },
      { userId: take.takenBy, name: 'specs.page_takes.undo' },
    )
  } catch (err) {
    if (!isApiError(err)) throw err
    // something about it refuses: it stays, and the others go on
    logger.warn('A page of a press could not be taken back', { event: 'specs.page_takes.stays', org_id: orgId, take_id: take.id, document_id: page.documentId, err })
    await db.withOrg(orgId, async (tx) => ((await holdPage(tx, page.id, 'taken')) ? pageBack(tx, page, ['used'], new Date(now())) : undefined), { name: 'specs.page_takes.stays' })
  }
}

async function whyItStays(tx: OrgTx, projectId: string, page: TakePageRow): Promise<PageStaysReason[]> {
  if (page.documentId === null) return ['deleted']
  // nobody begins to work with it while it is looked at
  const [there] = await tx.named('specs.page_takes.hold_page')<{ isThere: boolean }>`
    select d.deleted_at is null and s.deleted_at is null as "isThere" from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.id = ${page.documentId} for update of d`
  if (!there?.isThere) return ['deleted']
  return pageInUse(tx, { projectId, documentId: page.documentId, specId: page.specId, revision: page.revision ?? 0, takenAt: page.takenAt!, drawn: page.drawn.map((d) => d.id) })
}

/** The page goes: first as any page that somebody deletes, so that whatever counts on it hears of it, then for good. */
async function remove(env: PageTakesEnv, tx: OrgTx, take: TakeRow, page: TakePageRow, actor: SpecsChangeActor): Promise<void> {
  const documentId = page.documentId!
  await giveBack(env, tx, actor, page)
  if (page.specId !== null) await deleteSpec(tx, env.specs, actor, page.specId)
  else await deleteProjectDoc(tx, env.specs, actor, documentId)
  const waits = page.messageId !== null && (await pageTakenBack(env.chat, tx, { messageId: page.messageId, proposalId: page.proposalId, documentId }, { userId: actor.userId! }))
  // the text is nowhere else any more, so it stays among the deleted pages for 30 days
  if (!waits) return
  await recoveryDocumentTakenBack(tx, documentId)
  await pageLeftDocument(tx, documentId)
  const gone = { specs: page.specId === null ? [] : [page.specId], documents: page.specId === null ? [documentId] : [] }
  await forgetNoticesOf(tx, gone, new Date(env.chat.now() + 60_000))
  if (page.specId !== null) await tx.named('specs.page_takes.remove_spec')`delete from specs where org_id = ${tx.orgId} and id = ${page.specId} and deleted_at is not null`
  else await tx.named('specs.page_takes.remove')`delete from spec_documents where org_id = ${tx.orgId} and id = ${documentId} and deleted_at is not null`
  await forgetApis(tx)
  await emptyFolders(env, tx, actor, take.projectId, page.folders)
}

/** What was there before the page, and went under it or became its design, is again where it was. */
async function giveBack(env: PageTakesEnv, tx: OrgTx, actor: SpecsChangeActor, page: TakePageRow): Promise<void> {
  for (const { id, what, position } of page.drawn) {
    if (what === 'child') await tx.named('specs.page_takes.child_back')`
      update spec_documents set parent_id = null, position = coalesce(${position}, position) where org_id = ${tx.orgId} and id = ${id} and parent_id = ${page.documentId} and deleted_at is null`
    else {
      const [design] = await tx.named('specs.page_takes.design')`select 1 from spec_documents where org_id = ${tx.orgId} and id = ${id} and design_feature_id = ${page.documentId} and deleted_at is null`
      if (design) await updateProjectDoc(tx, env.specs, actor, id, { scope: 'module' })
    }
  }
}

/** Folders that were made for the page, the innermost first, as long as nothing is in them and nobody wrote about them. */
async function emptyFolders(env: PageTakesEnv, tx: OrgTx, actor: SpecsChangeActor, projectId: string, folders: readonly string[]): Promise<void> {
  if (folders.length === 0) return
  for (;;) {
    const [empty] = await tx.named('specs.page_takes.empty_folder')<{ id: string }>`
      select f.id from spec_folders f where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.id = any(${uuidArray(folders)}::uuid[]) and f.updated_at = f.created_at
        and not exists (select 1 from spec_folders c where c.org_id = f.org_id and c.parent_id = f.id) and not exists (select 1 from spec_folder_items i where i.org_id = f.org_id and i.folder_id = f.id) limit 1`
    if (!empty) return
    await deleteFolder(tx, env.specs, actor, projectId, empty.id)
  }
}
