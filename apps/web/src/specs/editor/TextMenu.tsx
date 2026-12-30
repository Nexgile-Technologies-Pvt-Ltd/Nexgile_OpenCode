/**
 * What a person can do with the text itself, as entries of the document's menu (PGE-2): Undo and Redo where there are no keys, the
 * mode with its keys, a name for the version of now, the outline, the history, what changed last, and the project's terms while they read.
 */
import { useContext, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BookA, GitCompareArrows, History, ListOrdered, Redo2, Tag, Undo2 } from 'lucide-react'
import { isMac } from '@/lib/platform'
import { platform } from '../../shell/platform'
import { compareWithLast } from '../versions/compare-last'
import { historyRights } from '../versions/history-model'
import { NameVersionDialog } from '../versions/NameVersionDialog'
import { askHistory } from './browser-undo'
import { useCopyPlaceEntry } from './CopyLinkEntry'
import { DocumentMenuContext, useInDocumentMenu } from './document-menu'
import { MODE_LABEL_KEYS, shortcutText } from './ModePicker'
import { SPEC_EDITOR_MODES, type ModeOption } from './modes'
import { showSpecSidePanel, type SpecDocumentContext, type SpecEditorMode } from './registries'

const HISTORY_STEPS = [
  { step: 'undo', icon: Undo2, name: 'specs.frame.menu.undo', nothing: 'specs.frame.menu.undoNothing' },
  { step: 'redo', icon: Redo2, name: 'specs.frame.menu.redo', nothing: 'specs.frame.menu.redoNothing' },
] as const

export interface TextMenuProps {
  ctx: SpecDocumentContext
  options: readonly ModeOption[]
  mode: SpecEditorMode
  onMode(mode: SpecEditorMode): void
  /** Why Editing is not offered to somebody whose role allows it, in words. */
  withheld: string | null
  terms: { offered: boolean; on: boolean; setOn(on: boolean): void }
  /** Shows the headings of the text; none for a source text. */
  onOutline: (() => void) | null
}

export function TextMenu({ ctx, options, mode, onMode, withheld, terms, onOutline }: TextMenuProps) {
  const { t } = useTranslation()
  const menu = useContext(DocumentMenuContext)
  const [isNaming, setNaming] = useState(false)
  useCopyPlaceEntry(ctx)
  // SGN-2.2: a guest reads the text, and nothing of how it came about
  const hasHistory = !ctx.guest
  const modes = SPEC_EDITOR_MODES.map((which, index) => {
    const option = options.find((one) => one.mode === which)
    if (!option && !(which === 'editing' && withheld)) return null
    return {
      id: `mode-${which}`,
      group: 'work' as const,
      order: 30 + index,
      label: t(MODE_LABEL_KEYS[which]),
      checked: which === mode,
      shortcut: shortcutText(which, isMac),
      notNow: option ? (option.disabled ? t('specs.editor.mode.comingSoon') : undefined) : (withheld ?? undefined),
      data: { 'data-mode': which },
      onSelect: () => onMode(which),
    }
  })
  // Ctrl+Z has no key on a phone, and nothing else there takes back a paste or a paragraph that went by mistake
  const steps = mode !== 'viewing' && window.matchMedia?.('(pointer: coarse)').matches ? HISTORY_STEPS : []
  useInDocumentMenu('text', [
    ...steps.map(({ step, icon, name, nothing }, index) => ({
      id: step,
      group: 'work' as const,
      // right before the modes, with nothing between the two
      order: 28 + index,
      icon,
      label: t(name),
      data: { 'data-history-step': step },
      onSelect: () => {
        if (!ctx.editor || ctx.editor.isDestroyed || !askHistory(ctx.editor.view.dom, step)) menu?.say(t(nothing))
      },
    })),
    ...modes,
    hasHistory && historyRights(ctx.allowed, false).name && { id: 'name-version', group: 'work', order: 40, icon: Tag, label: t('specs.frame.menu.nameVersion'), data: { 'data-name-current-version': '' }, onSelect: () => setNaming(true) },
    onOutline && { id: 'outline', group: 'see', order: 10, icon: ListOrdered, label: t('specs.editor.outline.title'), onSelect: onOutline },
    hasHistory && { id: 'history', group: 'see', order: 20, icon: History, label: t('specs.versions.panel.title'), onSelect: () => showSpecSidePanel('history') },
    hasHistory && {
      id: 'compare',
      group: 'see',
      order: 30,
      icon: GitCompareArrows,
      label: t('specs.frame.menu.compare'),
      onSelect: async () => ((await compareWithLast(platform, ctx)) ? undefined : t('specs.frame.menu.compareNone')),
    },
    terms.offered && { id: 'terms', group: 'see', order: 40, icon: BookA, label: t('specs.frame.menu.terms'), checked: terms.on, data: { 'data-terms-toggle': terms.on ? 'on' : 'off' }, onSelect: () => terms.setOn(!terms.on) },
  ])
  if (!isNaming) return null
  return (
    <NameVersionDialog
      client={platform}
      orgId={ctx.orgId}
      documentId={ctx.documentId}
      onClose={() => setNaming(false)}
      onDone={(version) => {
        setNaming(false)
        menu?.say(t('specs.versions.panel.named', { name: version.name ?? '' }))
      }}
    />
  )
}
