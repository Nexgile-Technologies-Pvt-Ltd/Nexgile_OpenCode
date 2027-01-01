/**
 * "Make something new" (ART-29, #262): typed starts for the Artifacts gallery and a project's
 * Artifacts tab.
 *
 * - `MakeSomethingNewRow`: the row of tiles (Docs, Slides, Sheets, Design, Data, Whiteboard),
 *   collapsible; whether it is folded is remembered (`localStorage`).
 * - A tile, or the + menu's item, opens `MakeNewDialog`: "What should it be about?", three example
 *   prompts for the type, **Start** and **Blank**.
 *   - **Start** opens a new chat (in the project, when there is one) that sends the prompt with the
 *     type (`SendMessageOptions.artifactType`); the server tells the agent to read the type's guide
 *     first (`create_artifact { type }`, the quickstart) and then make the artifact.
 *   - **Blank** creates an empty doc, sheet or board, or a starter deck, design or dashboard
 *     (`@nexgile/shared/artifacts/blank`), and opens it; a doc opens in edit mode.
 *   - Slides, designs and dashboards get a **Style** row (ART-58): Auto, or a design style that Start
 *     names (`artifactStyle`).
 * - Tiles show only the types the caller allows (settings and policy turn types off).
 */

import * as React from 'react'
import { useSetAtom } from 'jotai'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { BLANK_EDITS_ON_OPEN, MAKE_NEW_BETA, MAKE_NEW_TYPES, blankArtifactRequest, type MakeNewType } from '@nexgile/shared/artifacts/blank'
import type { ArtifactConfig } from '@nexgile/core/types'
import { ensureArtifactTheme } from '@nexgile/ui/artifacts'
import { artifactEditOnOpenAtom } from '@/atoms/artifacts'
import { useTheme } from '@/hooks/useTheme'
import { navigate, routes } from '@/lib/navigate'
import * as storage from '@/lib/local-storage'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { artifactTypeIcon, artifactTypeTint } from './artifact-icons'
import { StyleSwatches, styleParam, type StyleChoice } from './StyleSwatches'
import { useSameOpening } from '@/hooks/useTypedOn'
import { SavingFields } from '@/components/ui/saving-fields'

/** The types the Style row shows for (the ones a design style draws). */
const STYLED: ReadonlySet<MakeNewType> = new Set(['slides', 'design', 'data'])

export { MAKE_NEW_TYPES, type MakeNewType }

const EXAMPLE_COUNT = 3

/** The tiles a list of allowed types keeps, in the row's order. */
export function makeNewTypesShown(allowed?: ReadonlySet<string> | null): MakeNewType[] {
  return MAKE_NEW_TYPES.filter(type => !allowed || allowed.has(type))
}

/** The dialog a tile opens, and what opens it. */
export function useMakeNew(options: { workspaceId: string | null | undefined; projectId?: string; onOpenArtifact: (artifact: ArtifactConfig) => void }) {
  const [type, setType] = React.useState<MakeNewType | null>(null)
  const dialog = type && options.workspaceId ? (
    <MakeNewDialog
      key={type}
      type={type}
      workspaceId={options.workspaceId}
      projectId={options.projectId}
      onOpenArtifact={options.onOpenArtifact}
      onClose={() => setType(null)}
    />
  ) : null
  return { open: setType, dialog }
}

/** The "Make something new" row: a heading that folds it, then a tile per allowed type. */
export function MakeSomethingNewRow({ types, onPick, className }: { types: readonly MakeNewType[]; onPick: (type: MakeNewType) => void; className?: string }) {
  const { t } = useTranslation()
  const [collapsed, setCollapsed] = React.useState(() => storage.get<boolean>(storage.KEYS.artifactsMakeNewCollapsed, false))
  const toggle = () => {
    setCollapsed(value => {
      storage.set(storage.KEYS.artifactsMakeNewCollapsed, !value)
      return !value
    })
  }
  const listId = React.useId()
  const { isDark } = useTheme()
  // The type tints are the artifact palette's (--art-chart-N), defined under data-art-theme
  React.useEffect(() => { ensureArtifactTheme() }, [])
  if (types.length === 0) return null
  return (
    <section className={cn('@container/artifact-starts flex flex-col gap-3', className)} aria-labelledby={`${listId}-heading`} data-tab-scope="local" data-testid="artifacts-make-new">
      <h2 id={`${listId}-heading`} className="m-0">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={!collapsed}
          aria-controls={listId}
          className="-ml-1 inline-flex min-h-6 items-center gap-1.5 rounded-sm px-1 text-label-sm font-medium text-secondary outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent"
          data-testid="artifacts-make-new-toggle"
        >
          {t('artifacts.makeNew.title')}
          <ChevronDown aria-hidden className={cn('size-3.5 transition-transform', collapsed && '-rotate-90')} />
        </button>
      </h2>
      {!collapsed && (
        <ul id={listId} className="m-0 grid list-none grid-cols-1 gap-2.5 p-0 @min-[20rem]/artifact-starts:grid-cols-2 @min-[32rem]/artifact-starts:grid-cols-3 @min-[70rem]/artifact-starts:grid-cols-6" data-testid="artifacts-make-new-tiles">
          {types.map(type => {
            const Icon = artifactTypeIcon(type)
            const tint = type === 'doc' ? 'var(--art-chart-3)' : type === 'sheet' ? 'var(--art-chart-1)' : artifactTypeTint(type)
            return (
              <li key={type} className="min-w-0">
                <button
                  type="button"
                  onClick={() => onPick(type)}
                  className="group flex h-16 w-full items-center gap-2 rounded-xl border border-default bg-background px-3 text-left outline-none transition-[background-color,border-color,box-shadow] duration-150 hover:border-foreground/20 hover:bg-fill-hover hover:shadow-minimal focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none"
                  title={MAKE_NEW_BETA.has(type) ? `${t(`artifacts.makeNew.tile.${type}`)} (${t('artifacts.gallery.beta')})` : undefined}
                  data-testid={`artifacts-make-new-${type}`}
                >
                  <span
                    aria-hidden
                    data-art-theme={isDark ? 'dark' : 'light'}
                    className="flex size-9 shrink-0 items-center justify-center rounded-full"
                    style={{ color: tint, backgroundColor: `color-mix(in oklab, ${tint} 15%, transparent)` }}
                  >
                    <Icon className="size-[18px]" strokeWidth={1.75} />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-label font-medium text-foreground">{t(`artifacts.makeNew.tile.${type}`)}</span>
                  <ChevronRight aria-hidden className="size-3.5 shrink-0 text-tertiary transition-colors group-hover:text-foreground group-focus-visible:text-foreground motion-reduce:transition-none" />
                  {/* Keep the beta status available without crowding the compact row. */}
                  {MAKE_NEW_BETA.has(type) && <span className="sr-only">{t('artifacts.gallery.beta')}</span>}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

/** A tile's sheet: what it should be about, three examples, Start and Blank. */
function MakeNewDialog({ type, workspaceId, projectId, onOpenArtifact, onClose }: {
  type: MakeNewType
  workspaceId: string
  projectId?: string
  onOpenArtifact: (artifact: ArtifactConfig) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const setEditOnOpen = useSetAtom(artifactEditOnOpenAtom)
  const { isDark } = useTheme()
  const [prompt, setPrompt] = React.useState('')
  const [style, setStyle] = React.useState<StyleChoice>('auto')
  const [creating, setCreating] = React.useState(false)
  const textRef = React.useRef<HTMLTextAreaElement | null>(null)
  const Icon = artifactTypeIcon(type)
  const examples = Array.from({ length: EXAMPLE_COUNT }, (_, i) => t(`artifacts.makeNew.example.${type}.${i + 1}`))

  const start = () => {
    const input = prompt.trim()
    if (!input) return
    onClose()
    const chosen = STYLED.has(type) ? styleParam(style) : undefined
    navigate(routes.action.newSession({ input, send: true, artifactType: type, ...(chosen ? { artifactStyle: chosen } : {}), ...(projectId ? { project: projectId } : {}) }))
  }

  const sameOpening = useSameOpening()
  const blank = async () => {
    setCreating(true)
    const isThisOne = sameOpening()
    try {
      const artifact = await window.electronAPI.createArtifact(
        workspaceId,
        blankArtifactRequest(type, { name: t(`artifacts.makeNew.blankName.${type}`), description: t(`artifacts.makeNew.blankDescription.${type}`) }),
      )
      if (BLANK_EDITS_ON_OPEN.has(type)) setEditOnOpen(artifact.id)
      if (!isThisOne()) return
      onClose()
      onOpenArtifact(artifact)
    } catch (err) {
      if (isThisOne()) setCreating(false)
      toast.error(t('artifacts.makeNew.blankFailed'), { description: err instanceof Error ? err.message : String(err) })
    }
  }

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent className="sm:max-w-lg" data-testid="artifacts-make-new-dialog" data-type={type}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span data-art-theme={isDark ? 'dark' : 'light'} className="flex"><Icon aria-hidden className="size-4" style={{ color: artifactTypeTint(type) }} /></span>
            {t(`artifacts.makeNew.dialogTitle.${type}`)}
          </DialogTitle>
          <DialogDescription>{t('artifacts.makeNew.dialogDescription')}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={event => {
            event.preventDefault()
            start()
          }}
        >
          <SavingFields saving={creating} className="contents">
          <label className="flex flex-col gap-1.5">
            <span className="text-label font-medium">{t('artifacts.makeNew.aboutLabel')}</span>
            <Textarea
              ref={textRef}
              autoFocus
              rows={3}
              value={prompt}
              onChange={event => setPrompt(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault()
                  start()
                }
              }}
              placeholder={examples[0]}
              data-testid="artifacts-make-new-prompt"
            />
          </label>
          <div className="flex flex-col gap-1.5" role="group" aria-label={t('artifacts.makeNew.examples')}>
            <span aria-hidden className="text-label-sm text-tertiary">{t('artifacts.makeNew.examples')}</span>
            <div className="flex flex-col gap-1">
              {examples.map(example => (
                <button
                  key={example}
                  type="button"
                  onClick={() => {
                    setPrompt(example)
                    textRef.current?.focus()
                  }}
                  className="rounded-md border border-default px-2.5 py-1.5 text-left text-label text-secondary outline-none hover:bg-fill-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent"
                  data-testid="artifacts-make-new-example"
                >
                  {example}
                </button>
              ))}
            </div>
          </div>
          {STYLED.has(type) && <StyleSwatches value={style} onChange={setStyle} />}
          </SavingFields>
          <DialogFooter className="mt-1 sm:justify-between">
            <Button type="button" variant="secondary" disabled={creating} onClick={() => void blank()} data-testid="artifacts-make-new-blank">
              {t('artifacts.makeNew.blank')}
            </Button>
            <div className="flex gap-2">
              <Button type="button" variant="ghost" onClick={onClose}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" disabled={!prompt.trim() || creating} data-testid="artifacts-make-new-start">
                {t('artifacts.makeNew.start')}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
