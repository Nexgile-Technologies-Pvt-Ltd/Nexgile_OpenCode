/**
 * Feature / Bug choice for a new spec (KR-66). Used by the Specs panel's "+" dialog and the
 * composer's agent picker (Spec agent).
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Bug, Sparkles } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { SpecType } from '@nexgile/shared/specs/types'

export interface SpecTypeToggleProps {
  value: SpecType
  onChange: (type: SpecType) => void
  disabled?: boolean
  className?: string
}

export function SpecTypeToggle({ value, onChange, disabled, className }: SpecTypeToggleProps) {
  const { t } = useTranslation()
  const options: Array<{ type: SpecType; label: string; hint: string; icon: React.ReactNode }> = [
    { type: 'feature', label: t('specs.type.feature'), hint: t('specs.type.featureHint'), icon: <Sparkles className="size-3.5 shrink-0" aria-hidden /> },
    { type: 'bugfix', label: t('specs.type.bugfix'), hint: t('specs.type.bugfixHint'), icon: <Bug className="size-3.5 shrink-0" aria-hidden /> },
  ]

  return (
    <div role="radiogroup" aria-label={t('specs.type.label')} className={cn('grid grid-cols-2 gap-1.5', className)}>
      {options.map(option => {
        const selected = option.type === value
        return (
          <button
            key={option.type}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            onClick={() => onChange(option.type)}
            className={cn(
              'motion-press flex flex-col items-start gap-0.5 rounded-md px-2.5 py-2 text-left shadow-elev-0',
              'hover:bg-fill-hover disabled:pointer-events-none disabled:opacity-60',
              selected && 'bg-accent-tint text-accent hover:bg-accent-tint',
            )}
          >
            <span className="inline-flex items-center gap-1.5 text-label font-medium">
              {option.icon}
              {option.label}
            </span>
            <span className={cn('text-label-sm', selected ? 'text-accent' : 'text-tertiary')}>{option.hint}</span>
          </button>
        )
      })}
    </div>
  )
}
