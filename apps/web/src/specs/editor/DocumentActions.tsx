/**
 * The buttons later issues add to the spec page (SPC-03 step 7): `registerSpecDocumentAction` with placement `toolbar`
 * shows in the document toolbar, with placement `selection` in the menu beside selected text (only while text is
 * selected). Each shows while its `visible(ctx)` says so (read again when the kill switches change); one whose `visible` throws is hidden and reported. A `run`
 * that fails shows its own message under the buttons, never a blank page.
 *
 * The selection menu follows the editor in the page's order, so Tab from the editor reaches it.
 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { Item } from '@radix-ui/react-dropdown-menu'
import { ClipboardCheck, Download, Plus, Share2, Sparkles } from 'lucide-react'
import { focusMenuButton, SpecMenu, menuRow } from '../components/SpecMenu'
import { flagsStore } from '../../shell/flags'
import { shownActions, useSpecDocumentActions, type SpecDocumentAction, type SpecDocumentContext } from './registries'
import { reportEditorProblem } from './report'

function useRun(ctx: SpecDocumentContext) {
  const { t } = useTranslation()
  const [failure, setFailure] = useState<string | null>(null)
  const run = async (action: SpecDocumentAction) => {
    setFailure(null)
    try {
      await action.run(ctx)
    } catch (error) {
      reportEditorProblem(error, 'action', action.id)
      setFailure(error instanceof Error && error.message ? error.message.slice(0, 300) : t('specs.editor.action.failed', { action: t(action.labelKey) }))
    }
  }
  return { failure, run }
}

function report(error: unknown, id: string) {
  reportEditorProblem(error, 'action', id)
}

/** An action's `visible` may read the organisation's kill switches: the buttons follow an answer that changes one. */
function useFlagsVersion(): number {
  return useSyncExternalStore(flagsStore.subscribe, flagsStore.snapshot, flagsStore.snapshot)
}

const groups = {
  insert: { label: 'specs.editor.toolbar.insert', icon: Plus },
  agent: { label: 'specs.editor.toolbar.agent', icon: Sparkles },
  review: { label: 'specs.editor.toolbar.review', icon: ClipboardCheck },
  export: { label: 'specs.editor.toolbar.export', icon: Download },
  share: { label: 'specs.editor.toolbar.share', icon: Share2 },
}

function groupOf(id: string): keyof typeof groups {
  if (id === 'repo.download' || id === 'doc-files.download') return 'export'
  if (id === 'share-requirement' || id === 'shares.share' || id.startsWith('design-docs.')) return 'share'
  if (['agent.analyze', 'agent.review', 'agent.check-design', 'agent.compare-old-specs', 'tests.draft'].includes(id)) return 'review'
  if (id.startsWith('agent.')) return 'agent'
  return 'insert'
}

export function DocumentToolbar({ ctx, grouped = false }: { ctx: SpecDocumentContext; grouped?: boolean }) {
  const { t } = useTranslation()
  useFlagsVersion()
  const actions = shownActions(useSpecDocumentActions(), 'toolbar', ctx, report)
  const { failure, run } = useRun(ctx)
  if (actions.length === 0) return null
  return (
    <div className="flex flex-col gap-1" data-document-tools="">
      <div role="toolbar" aria-label={t('specs.editor.toolbar.label')} className="flex flex-wrap gap-1" data-document-toolbar="">
        {grouped ? Object.entries(groups).map(([group, { label, icon }]) => {
          const items = actions.filter(action => groupOf(action.id) === group)
          if (!items.length) return null
          return (
            <SpecMenu key={group} label={t(label)} icon={icon}>
              {items.map(action => (
                <Item
                  key={action.id}
                  className={menuRow}
                  data-document-action={action.id}
                  onSelect={(event) => {
                    focusMenuButton(event)
                    void run(action)
                  }}
                >
                  {t(action.labelKey)}
                </Item>
              ))}
            </SpecMenu>
          )
        }) : actions.map(action => (
          <button key={action.id} type="button" className="rounded border border-border px-2 py-1 text-label-sm hover:bg-foreground/[0.06]" onClick={() => void run(action)} data-document-action={action.id}>
            {ctx.kind === 'knowledge' && groupOf(action.id) === 'export' && <Download aria-hidden className="size-4 text-accent" />}
            {t(action.labelKey)}
          </button>
        ))}
      </div>
      {failure && <p role="alert" className="text-label-sm text-destructive" data-action-failure="">{failure}</p>}
    </div>
  )
}

/** Where the selection menu sits, in the editor area's coordinates (null: no menu). */
export interface MenuPlace {
  /** Below the last line of the selection. */
  top: number
  left: number
  /** The top of its first line, for a menu that has to stand above it. */
  firstLine?: number
}

/** How long a double click can still become a triple one. */
const THIRD_CLICK_MS = 500

/**
 * Whether a double or a triple click was just made. The second click selects a word, and the menu comes up below it,
 * which may be where the pointer is: the third click is meant for the text and not for a button of the menu. The menu
 * stays out of the way during the third click too, because the editor asks which element lies under the pointer: with
 * the menu there, a triple click in a cell of a table selected the whole table.
 */
export function useThirdClickDue(): boolean {
  const [due, setDue] = useState(false)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const pressed = (event: MouseEvent) => {
      clearTimeout(timer)
      const many = event.detail >= 2
      setDue(many)
      if (many) timer = setTimeout(() => setDue(false), THIRD_CLICK_MS)
    }
    document.addEventListener('mousedown', pressed, true)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('mousedown', pressed, true)
    }
  }, [])
  return due
}

export function SelectionMenu({ ctx, place }: { ctx: SpecDocumentContext; place: MenuPlace | null }) {
  const { t } = useTranslation()
  useFlagsVersion()
  const actions = shownActions(useSpecDocumentActions(), 'selection', ctx, report)
  const { failure, run } = useRun(ctx)
  const thirdClickDue = useThirdClickDue()
  if ((actions.length === 0 || !place) && !failure) return null
  return (
    <div
      role="toolbar"
      aria-label={t('specs.editor.selectionMenu.label')}
      className={`absolute z-10 flex max-w-[min(32rem,90%)] flex-col gap-1 rounded-md border border-border bg-background p-1 shadow-modal-small ${thirdClickDue ? 'pointer-events-none' : ''}`}
      style={place ? { top: place.top, left: place.left } : { top: 0, right: 0 }}
      data-selection-menu=""
    >
      <div className="flex flex-wrap gap-1">
        {actions.map(action => (
          <button
            key={action.id}
            type="button"
            className="rounded px-2 py-1 text-label-sm hover:bg-foreground/[0.06]"
            onMouseDown={event => event.preventDefault()}
            onClick={() => void run(action)}
            data-document-action={action.id}
          >
            {t(action.labelKey)}
          </button>
        ))}
      </div>
      {failure && <p role="alert" className="px-1 text-label-sm text-destructive" data-action-failure="">{failure}</p>}
    </div>
  )
}
