/**
 * The work items of a spec's `tasks.md`, in the document (SPC-10 step 7):
 *
 * - `CreateWorkItemsBar`: on the tasks document's toolbar row, "3 new task lines" and **Create work items** for people
 *   allowed `workItem.write`, when lines have no item yet (generation runs on its own when the tasks phase is approved;
 *   this is for lines added since, and for Quick specs). Lines that are only for requirements that are "not now"
 *   (SCP-11) get none: the bar says how many. It calls step 6's generate route; the `_Item:` lines then come
 *   back through the live document.
 * - `WorkItemsInDocument`: reads the document's task lines (300 ms after it changes) and the spec's items (again when
 *   SPC-02's project event stream says something changed), shows the bar, and puts a `TaskItemChip` into each linked
 *   line's slot (`data-work-item-slot` of SPC-03's task node view). It listens on the page's shared stream
 *   (`onProjectEvent`), never one of its own: each stream holds one of the browser's six connections to the site, and
 *   with all six held the editor's own requests (its co-editing ticket) wait until they time out.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { Editor, JSONContent } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { readSpecTasks } from '@nexgile/spec-editor'
import { fullWorkItems, type WorkItem } from '@nexgile/platform-client'
import { RequestError } from '../../notifications/RequestError'
import { SecondaryButton } from '../../pages/page-parts'
import { platform } from '../../shell/platform'
import type { SpecDocumentContext } from '../editor/registries'
import { useBeforePaint } from '../components/before-paint'
import { lookSoon } from '../hooks/looks-in-a-row'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { workItemPath } from '../paths'
import { useNotNow } from '../scope/document-scope'
import { onProjectEvent } from '../versions/store'
import { workItemProblem, type WorkItemProblem } from './errors'
import { itemRights, newTaskLines, type TaskLine } from './model'
import { TaskItemChip } from './TaskItemChip'

/** The most items of a spec the document reads (100 a page). */
export const DOCUMENT_ITEMS_MAX = 2_000

export interface CreateWorkItemsBarProps {
  count: number
  /** The lines left out because their requirements are "not now". */
  notNow?: number
  busy: boolean
  problem: WorkItemProblem | null
  done: { created: number } | null
  onCreate(): void
}

export function CreateWorkItemsBar({ count, notNow = 0, busy, problem, done, onCreate }: CreateWorkItemsBarProps) {
  const { t } = useTranslation()
  if (count === 0 && notNow === 0 && !problem && !done) return null
  return (
    <div className="flex flex-col gap-2" data-create-work-items="">
      {count > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-md border border-border bg-foreground/[0.03] px-3 py-2">
          <span className="text-label-sm" data-new-task-lines={count}>{t('specs.workItems.bar.newLines', { count })}</span>
          <SecondaryButton onClick={onCreate} disabled={busy} aria-busy={busy} data-create-work-items-button="">
            {busy ? t('specs.workItems.bar.creating') : t('specs.workItems.bar.create')}
          </SecondaryButton>
        </div>
      )}
      {notNow > 0 && <p className="px-1 text-label-sm text-foreground/70" data-task-lines-not-now={notNow}>{t('specs.workItems.bar.notNow', { count: notNow })}</p>}
      {problem && <RequestError problem={problem} />}
      <div className="sr-only" aria-live="polite">{done ? t('specs.workItems.bar.created', { count: done.created }) : ''}</div>
    </div>
  )
}

/** The task lines of the editor's document, with the key of each `_Item:` line and what each is for; a suggested line counts once it is accepted. */
export function taskLinesOf(doc: ProseMirrorNode | JSONContent): TaskLine[] {
  return readSpecTasks(doc).filter(task => !task.waiting).map(task => ({ id: task.id, itemKey: task.itemKey ?? null, parentId: task.parentId, requirements: task.requirements }))
}

async function readItems(client: SpecsClient, orgId: string, projectId: string, specId: string): Promise<WorkItem[]> {
  const out: WorkItem[] = []
  let cursor: string | undefined
  do {
    const page = await client.call('specs.workItems.list', { params: { orgId, projectId }, query: { specId, limit: 100, ...(cursor ? { cursor } : {}) } })
    // asked without `fields`: every column is there
    out.push(...fullWorkItems(page.items))
    cursor = page.nextCursor ?? undefined
  } while (cursor && out.length < DOCUMENT_ITEMS_MAX)
  return out
}

/** The chips and the bar of one tasks document (rendered by the editor for `tasks` documents of a spec). */
export function WorkItemsInDocument({ ctx, editor, orgSlug, client = platform }: { ctx: SpecDocumentContext; editor: Editor | null; orgSlug: string; client?: SpecsClient }) {
  const specId = ctx.kind === 'tasks' ? ctx.specId : null
  const [items, setItems] = useState<WorkItem[] | null>(null)
  const [isUnread, setUnread] = useState(false)
  const [lines, setLines] = useState<TaskLine[]>([])
  const [slots, setSlots] = useState<Array<{ el: HTMLElement; key: string }>>([])
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<WorkItemProblem | null>(null)
  const [done, setDone] = useState<{ created: number } | null>(null)
  const notNow = useNotNow({ orgId: ctx.orgId, projectId: ctx.projectId, documentId: ctx.documentId, specId }, client)
  const latest = useRef({ orgId: ctx.orgId, projectId: ctx.projectId, specId })
  latest.current = { orgId: ctx.orgId, projectId: ctx.projectId, specId }

  const load = useCallback(async () => {
    const { orgId, projectId, specId: id } = latest.current
    if (!id) return
    try {
      setItems(await readItems(client, orgId, projectId, id))
    } catch {
      // the chips wait for the next change; the document itself is unaffected
      setUnread(true)
    }
  }, [client])

  useEffect(() => {
    void load()
  }, [load, specId])
  // the items again after a change of the project, `lookSoon`, on the page's shared stream
  useEffect(() => {
    if (!specId) return
    const looks = lookSoon(() => void load())
    const stop = onProjectEvent(ctx.orgId, ctx.projectId, looks.soon)
    return () => {
      looks.stop()
      stop()
    }
  }, [ctx.orgId, ctx.projectId, specId, load])

  // the lines and the slots, 300 ms after the document changes
  useEffect(() => {
    if (!editor || !specId) return
    let timer: ReturnType<typeof setTimeout> | null = null
    let hasLines = false
    const read = () => {
      timer = null
      if (editor.isDestroyed) return
      const next = taskLinesOf(editor.state.doc)
      hasLines = next.length > 0
      setLines(next)
      const found: Array<{ el: HTMLElement; key: string }> = []
      const rows = Array.from(editor.view.dom.querySelectorAll<HTMLElement>('li[data-type="spec-task"]'))
      rows.forEach((row, i) => {
        const line = rows.length === next.length ? next[i] : next.find(l => l.id === row.getAttribute('data-task-id'))
        const slot = row.querySelector<HTMLElement>('[data-work-item-slot]')
        if (line?.itemKey && slot) found.push({ el: slot, key: line.itemKey })
      })
      setSlots(found)
    }
    // the text that comes when the page opens is drawn with its chips: a moment later they would push down what somebody reads
    const soon = () => {
      if (!hasLines) read()
      else if (timer === null) timer = setTimeout(read, 300)
    }
    read()
    editor.on('update', soon)
    return () => {
      editor.off('update', soon)
      if (timer !== null) clearTimeout(timer)
    }
  }, [editor, specId])

  // on a phone a chip takes a line of its own: the text comes with them
  const isAsked = specId !== null && items === null && !isUnread
  useBeforePaint(() => void editor?.view.dom.closest('.spec-editor')?.toggleAttribute('data-waits-for-chips', isAsked), [editor, isAsked])

  if (!specId || items === null) return null
  const byKey = new Map(items.map(i => [i.key, i]))
  const fresh = itemRights(ctx.allowed).edit ? newTaskLines(lines, new Set(byKey.keys()), notNow) : { count: 0, notNow: 0 }

  const create = async () => {
    setBusy(true)
    setProblem(null)
    setDone(null)
    try {
      const result = await client.call('specs.workItems.generate', { params: { orgId: ctx.orgId, specId } })
      setDone({ created: result.created.length })
      await load()
    } catch (error) {
      setProblem(workItemProblem(error))
    } finally {
      setBusy(false)
    }
  }

  // one chip per slot: a key used twice (a pasted copy) gets its own item on the next run
  const seen = new Set<string>()
  return (
    <>
      <CreateWorkItemsBar count={fresh.count} notNow={fresh.notNow} busy={busy} problem={problem} done={done} onCreate={() => void create()} />
      {slots.map(({ el, key }) => {
        const item = byKey.get(key)
        if (!item || seen.has(key) || !el.isConnected) return null
        seen.add(key)
        return createPortal(<TaskItemChip item={item} href={workItemPath(orgSlug, key.replace(/-\d+$/, ''), key)} />, el, key)
      })}
    </>
  )
}
