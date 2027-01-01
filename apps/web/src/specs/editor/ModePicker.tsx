/**
 * Editing, Suggesting and Viewing (SPC-03 step 4): a radio group with the modes `availableModes` offers, the
 * shortcut of each in its name, and why Editing is not offered when the person's role would allow it. Arrow keys
 * move between the modes, as in any radio group.
 */
import { useRef, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Eye, MessageSquarePlus, PencilLine } from 'lucide-react'
import { MODE_SHORTCUTS, type ModeOption } from './modes'
import type { SpecEditorMode } from './registries'
import { ctrlKeyName } from '@nexgile/ui/shortcut-label'

export const MODE_LABEL_KEYS: Record<SpecEditorMode, string> = {
  editing: 'specs.editor.mode.editing',
  suggesting: 'specs.editor.mode.suggesting',
  viewing: 'specs.editor.mode.viewing',
}

/** The shortcut as people read it: `Ctrl+Alt+E`, or `⌘⌥E` on macOS. */
export function shortcutText(mode: SpecEditorMode, mac: boolean): string {
  const letter = MODE_SHORTCUTS[mode].slice(-1)
  return mac ? `⌘⌥${letter}` : `${ctrlKeyName()}+Alt+${letter}`
}

export function ModePicker({ options, mode, onChange, mac }: { options: readonly ModeOption[]; mode: SpecEditorMode; onChange: (mode: SpecEditorMode) => void; mac: boolean }) {
  const { t } = useTranslation()
  const buttons = useRef(new Map<SpecEditorMode, HTMLButtonElement>())
  const usable = options.filter(option => option.disabled === null).map(option => option.mode)

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0
    if (step === 0 || usable.length === 0) return
    event.preventDefault()
    const index = usable.indexOf(mode)
    const next = usable[(index + step + usable.length) % usable.length]!
    onChange(next)
    buttons.current.get(next)?.focus()
  }

  return (
    <div role="radiogroup" aria-label={t('specs.editor.mode.label')} data-specs-segments="compact" className="inline-flex border border-border" onKeyDown={onKeyDown} data-mode-picker="">
      {options.map(option => {
        const selected = option.mode === mode
        const Icon = { editing: PencilLine, suggesting: MessageSquarePlus, viewing: Eye }[option.mode]
        const disabled = option.disabled !== null
        return (
          <button
            key={option.mode}
            ref={element => {
              if (element) buttons.current.set(option.mode, element)
              else buttons.current.delete(option.mode)
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-disabled={disabled || undefined}
            aria-keyshortcuts={mac ? `Meta+Alt+${MODE_SHORTCUTS[option.mode].slice(-1)}` : `Control+Alt+${MODE_SHORTCUTS[option.mode].slice(-1)}`}
            tabIndex={selected ? 0 : -1}
            title={disabled ? t('specs.editor.mode.comingSoon') : t('specs.editor.mode.shortcut', { shortcut: shortcutText(option.mode, mac) })}
            data-mode={option.mode}
            data-mode-disabled={option.disabled ?? undefined}
            onClick={() => {
              if (!disabled) onChange(option.mode)
            }}
            className={`px-2.5 py-1 text-label-sm ${selected ? 'bg-foreground text-background' : disabled ? 'cursor-not-allowed text-foreground/70' : 'text-foreground/80 hover:bg-foreground/[0.06]'}`}
          >
            <Icon aria-hidden className="hidden size-3.5" />
            {t(MODE_LABEL_KEYS[option.mode])}
            {disabled && <span className="ml-1 text-[0.7rem]">({t('specs.editor.mode.comingSoon')})</span>}
          </button>
        )
      })}
    </div>
  )
}
