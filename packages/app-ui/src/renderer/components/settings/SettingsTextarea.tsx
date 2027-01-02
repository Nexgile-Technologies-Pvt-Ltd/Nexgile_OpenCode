/**
 * SettingsTextarea
 *
 * Multiline text input with label and optional character count.
 */

import * as React from 'react'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import { settingsUI } from './SettingsUIConstants'
import { useSettingOff } from './OwnerOnlySettings'

export interface SettingsTextareaProps {
  /** Textarea label */
  label?: string
  /** The accessible name of a field whose label is the title of its section */
  ariaLabel?: string
  /** Optional description below label */
  description?: string
  /** Current value */
  value: string
  /** Change handler */
  onChange: (value: string) => void
  /** Placeholder text */
  placeholder?: string
  /** Maximum character length */
  maxLength?: number
  /** Number of visible rows */
  rows?: number
  /** Disabled state */
  disabled?: boolean
  /** The channel that this row calls (`useSettingOff`); none is needed on a page that is wholly the workspace's */
  changes?: string
  /** Error message */
  error?: string
  /** Additional className */
  className?: string
  /** Whether inside a card */
  inCard?: boolean
}

/**
 * SettingsTextarea - Multiline text input with character count
 *
 * @example
 * <SettingsTextarea
 *   label="Notes"
 *   description="Additional context for the AI assistant"
 *   value={notes}
 *   onChange={setNotes}
 *   maxLength={2000}
 *   rows={4}
 * />
 */
export function SettingsTextarea({
  label,
  ariaLabel,
  description,
  value,
  onChange,
  placeholder,
  maxLength,
  rows = 4,
  disabled,
  changes,
  error,
  className,
  inCard = false,
}: SettingsTextareaProps) {
  const isReadOnly = useSettingOff(changes)
  const id = React.useId()
  const charCount = value.length
  const isOverLimit = maxLength !== undefined && charCount > maxLength

  return (
    <div
      className={cn(
        'space-y-2',
        inCard && settingsUI.cardPadding,
        className
      )}
    >
      {label && (
        <div className={settingsUI.labelGroup}>
          <Label htmlFor={id} className={settingsUI.label}>
            {label}
          </Label>
          {description && (
            <p className={cn(settingsUI.description, settingsUI.labelDescriptionGap)}>{description}</p>
          )}
        </div>
      )}
      <div className="relative">
        <Textarea
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          rows={rows}
          disabled={disabled}
          readOnly={isReadOnly}
          aria-label={label ? undefined : ariaLabel}
          aria-invalid={error || isOverLimit ? true : undefined}
          aria-describedby={[error && `${id}-error`, isOverLimit && `${id}-too-long`].filter(Boolean).join(' ') || undefined}
          className={cn(
            'resize-y min-h-[120px]',
            maxLength && 'pb-6'
          )}
        />
        {maxLength !== undefined && (
          <div
            id={`${id}-too-long`}
            className={cn(
              'pointer-events-none absolute bottom-2 right-3 text-label-sm tabular-nums',
              isOverLimit ? 'text-destructive' : 'text-tertiary'
            )}
          >
            {charCount}/{maxLength}
          </div>
        )}
      </div>
      {/* Several errors come one a line (the wrong lines of a site list) */}
      {error && <p id={`${id}-error`} className="whitespace-pre-line text-label-sm text-destructive">{error}</p>}
    </div>
  )
}
