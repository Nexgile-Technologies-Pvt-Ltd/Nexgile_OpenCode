/**
 * Mode picker chip in the composer toolbar (MSH-01): the role the session works in (Code, Chat,
 * Plan, …). Separate from the permission chip: the mode decides the role prompt and which tools
 * the model is offered, the permission level decides what needs approval. Choosing a mode updates
 * the session's `modeSlug`; tool calls follow it at once, the role prompt from the next message.
 * Hidden modes are never listed.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Shapes } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import { DEFAULT_MODE_SLUG, listedModes, normalizeSessionModeSlug, getAllModes, type ModeConfig } from '@nexgile/shared/modes'
import { COMPOSER_CHIP } from './composer-styles'
import { useModeText } from './mode-text'

export interface ComposerSessionModeChipProps {
  /** The session's mode slug (undefined = Code) */
  modeSlug?: string
  onModeChange: (modeSlug: string) => void
  /** Custom modes listed after the built-in ones */
  customModes?: ModeConfig[]
  compact?: boolean
  disabled?: boolean
}

export function ComposerSessionModeChip({
  modeSlug,
  onModeChange,
  customModes,
  compact = false,
  disabled,
}: ComposerSessionModeChipProps) {
  const { t } = useTranslation()
  const modeText = useModeText()
  const [open, setOpen] = React.useState(false)
  // Optimistic local state - updates immediately, syncs with prop (confirmation from backend)
  const [optimistic, setOptimistic] = React.useState(normalizeSessionModeSlug(modeSlug))
  React.useEffect(() => {
    setOptimistic(normalizeSessionModeSlug(modeSlug))
  }, [modeSlug])

  const modes = React.useMemo(() => listedModes(getAllModes(customModes)), [customModes])
  const all = React.useMemo(() => getAllModes(customModes), [customModes])
  const current = all.find(mode => mode.slug === optimistic)
  const currentName = current ? modeText.name(current) : optimistic

  const select = (slug: string) => {
    if (slug !== optimistic) {
      setOptimistic(slug)
      onModeChange(slug)
    }
    setOpen(false)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t('modes.picker.label')}
          aria-haspopup="dialog"
          data-mode={optimistic}
          disabled={disabled}
          title={`${t('modes.picker.label')}: ${currentName}`}
          className={cn(
            COMPOSER_CHIP,
            'shrink-0',
            optimistic !== DEFAULT_MODE_SLUG && 'bg-accent-tint text-accent hover:bg-accent-tint hover:text-accent data-[state=open]:bg-accent-tint data-[state=open]:text-accent [&_svg]:text-accent',
          )}
        >
          <Shapes className="size-4 shrink-0" aria-hidden />
          {!compact && <span className="@max-[32rem]/panel:hidden" data-mode-name>{currentName}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" sideOffset={6} className="w-80 p-1.5">
        <div className="px-2 pb-1 pt-0.5 text-label-sm text-tertiary">{t('modes.picker.hint')}</div>
        <div role="listbox" aria-label={t('modes.picker.label')} className="max-h-[min(28rem,60vh)] space-y-0.5 overflow-y-auto">
          {modes.map(mode => {
            const selected = mode.slug === optimistic
            return (
              <button
                key={mode.slug}
                type="button"
                role="option"
                aria-selected={selected}
                data-mode-option={mode.slug}
                onClick={() => select(mode.slug)}
                className={cn(
                  'motion-press flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-fill-hover',
                  selected && 'bg-fill-selected',
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-label font-medium text-foreground">{modeText.name(mode)}</span>
                  {modeText.description(mode) && (
                    <span className="block text-label-sm text-tertiary">{modeText.description(mode)}</span>
                  )}
                </span>
                {selected && <Check className="mt-0.5 size-4 shrink-0 text-secondary" aria-hidden />}
              </button>
            )
          })}
        </div>
      </PopoverContent>
    </Popover>
  )
}
