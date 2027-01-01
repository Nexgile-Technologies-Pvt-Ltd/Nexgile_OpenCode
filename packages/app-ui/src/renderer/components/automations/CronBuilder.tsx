/**
 * CronBuilder
 *
 * Visual cron expression builder with three synchronized layers:
 * 1. Preset buttons — common schedules
 * 2. Visual fields — 5 interactive fields with dropdowns
 * 3. Raw expression — editable text input
 *
 * Plus human-readable summary and next-run preview.
 */

import * as React from 'react'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { useState, useCallback, useId, useMemo, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Clock, AlertCircle } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { TFunction } from 'i18next'
import { describeCron as describeCronExpression, computeNextRuns, cronProblem, type CronProblem } from './utils'

// ============================================================================
// Presets
// ============================================================================

interface CronPreset {
  label: string
  cron: string
  description: string
}

const PRESETS: CronPreset[] = [
  { label: 'cronBuilder.preset.minute',       cron: '* * * * *',     description: 'cronBuilder.preset.minuteHint' },
  { label: 'cronBuilder.preset.quarter',       cron: '*/15 * * * *',  description: 'cronBuilder.preset.quarterHint' },
  { label: 'cronBuilder.preset.hour',         cron: '0 * * * *',     description: 'cronBuilder.preset.hourHint' },
  { label: 'cronBuilder.preset.midnight',  cron: '0 0 * * *',     description: 'cronBuilder.preset.midnightHint' },
  { label: 'cronBuilder.preset.morning',       cron: '0 9 * * *',     description: 'cronBuilder.preset.morningHint' },
  { label: 'cronBuilder.preset.weekdays',    cron: '0 9 * * 1-5',   description: 'cronBuilder.preset.weekdaysHint' },
  { label: 'cronBuilder.preset.monthly',     cron: '0 0 1 * *',     description: 'cronBuilder.preset.monthlyHint' },
]

// ============================================================================
// Cron Field Definitions
// ============================================================================

interface FieldDef {
  label: string
  min: number
  max: number
  options?: { value: string; label: string }[]
}

const FIELDS: FieldDef[] = [
  { label: 'cronBuilder.field.minute', min: 0, max: 59 },
  { label: 'cronBuilder.field.hour', min: 0, max: 23 },
  { label: 'cronBuilder.field.day', min: 1, max: 31 },
  { label: 'cronBuilder.field.month', min: 1, max: 12, options: [
    { value: '1', label: 'Jan' }, { value: '2', label: 'Feb' }, { value: '3', label: 'Mar' },
    { value: '4', label: 'Apr' }, { value: '5', label: 'May' }, { value: '6', label: 'Jun' },
    { value: '7', label: 'Jul' }, { value: '8', label: 'Aug' }, { value: '9', label: 'Sep' },
    { value: '10', label: 'Oct' }, { value: '11', label: 'Nov' }, { value: '12', label: 'Dec' },
  ]},
  { label: 'cronBuilder.field.weekday', min: 0, max: 6, options: [
    { value: '0', label: 'Sun' }, { value: '1', label: 'Mon' }, { value: '2', label: 'Tue' },
    { value: '3', label: 'Wed' }, { value: '4', label: 'Thu' }, { value: '5', label: 'Fri' },
    { value: '6', label: 'Sat' },
  ]},
]

// ============================================================================
// Helpers
// ============================================================================

function problemText(problem: CronProblem, t: TFunction): string {
  if (problem.kind === 'parts') return t('automations.cron.needsParts')
  if (problem.kind === 'never') return t('automations.cron.neverRuns')
  const field = FIELDS[problem.field]!
  return t('automations.cron.badField', { field: t(field.label), value: problem.value, min: field.min, max: field.max })
}

// ============================================================================
// Field Editor
// ============================================================================

interface CronFieldProps {
  field: FieldDef
  value: string
  onChange: (value: string) => void
}

function CronField({ field, value, onChange }: CronFieldProps) {
  const { t } = useTranslation()
  return (
    <label className="flex flex-col gap-1">
      <span className="text-label-sm font-medium text-tertiary">
        {t(field.label)}
      </span>
      <input
        spellCheck={false}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="field-surface h-control-lg w-full rounded-md px-2 text-center font-mono text-mono-ui"
        placeholder="*"
      />
    </label>
  )
}

// ============================================================================
// Component
// ============================================================================

export interface CronBuilderProps {
  value?: string
  onChange?: (cron: string) => void
  timezone?: string
  onTimezoneChange?: (tz: string) => void
  className?: string
}

export function CronBuilder({
  value = '0 9 * * 1-5',
  onChange,
  timezone,
  onTimezoneChange,
  className,
}: CronBuilderProps) {
  const { t } = useTranslation()
  const errorId = useId()
  const [rawInput, setRawInput] = useState(value)
  const [fields, setFields] = useState<string[]>(value.split(/\s+/))

  // Sync raw input and fields
  useEffect(() => {
    setRawInput(value)
    const parts = value.trim().split(/\s+/)
    if (parts.length === 5) setFields(parts)
  }, [value])

  // Update from raw input. What is typed always goes to the form around it, unfinished or not: it would save the
  // schedule from before otherwise
  const handleRawChange = useCallback((raw: string) => {
    setRawInput(raw)
    onChange?.(raw)
  }, [onChange])

  // Update from field editor
  const handleFieldChange = useCallback((index: number, val: string) => {
    const newFields = [...fields]
    newFields[index] = val || '*'
    setFields(newFields)
    const cron = newFields.join(' ')
    setRawInput(cron)
    onChange?.(cron)
  }, [fields, onChange])

  // Apply preset
  const handlePreset = useCallback((cron: string) => {
    setRawInput(cron)
    setFields(cron.split(/\s+/))
    onChange?.(cron)
  }, [onChange])

  const problem = useMemo(() => cronProblem(rawInput), [rawInput])
  const validationError = problem ? problemText(problem, t) : null
  const description = useMemo(() => describeCronExpression(rawInput), [rawInput])
  const nextRuns = useMemo(() => computeNextRuns(rawInput, 3, timezone), [rawInput, timezone])

  return (
    <div className={cn('space-y-5', className)}>
      {/* Layer 1: Common Schedules */}
      <div className="space-y-2">
        <h4 className="text-label font-semibold text-foreground">
          {t('cronBuilder.commonSchedules')}
        </h4>
        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map((preset) => (
            <button
              key={preset.cron}
              type="button"
              onClick={() => handlePreset(preset.cron)}
              aria-pressed={rawInput === preset.cron}
              className={cn(
                'motion-press inline-flex h-control items-center rounded-full px-2.5 text-label font-medium',
                rawInput === preset.cron
                  ? 'bg-fill-selected text-foreground inset-ring inset-ring-border'
                  : 'text-secondary inset-ring inset-ring-border hover:bg-fill-hover hover:text-foreground'
              )}
            >
              {t(preset.label)}
            </button>
          ))}
        </div>
      </div>

      {/* Layer 2: Custom Schedule */}
      <div className="space-y-2">
        <h4 className="text-label font-semibold text-foreground">
          {t('cronBuilder.customSchedule')}
        </h4>
        <div className="grid grid-cols-5 gap-2">
          {FIELDS.map((field, i) => (
            <CronField
              key={field.label}
              field={field}
              value={fields[i] || '*'}
              onChange={(val) => handleFieldChange(i, val)}
            />
          ))}
        </div>
      </div>

      {/* Layer 3: Advanced */}
      <div className="space-y-2">
        <h4 className="text-label font-semibold text-foreground">
          {t('cronBuilder.advanced')}
        </h4>
        <input
          spellCheck={false}
          type="text"
          value={rawInput}
          onChange={(e) => handleRawChange(e.target.value)}
          aria-label={t('automations.labelScheduleExpression')}
          aria-invalid={validationError ? true : undefined}
          aria-describedby={validationError ? errorId : undefined}
          className="field-surface h-control-lg w-full rounded-md px-2.5 font-mono text-mono-ui"
          placeholder="* * * * *"
        />
        {validationError && (
          <div id={errorId} className="flex items-center gap-1.5 text-label-sm text-destructive">
            <AlertCircle className="size-3.5" aria-hidden />
            {validationError}
          </div>
        )}
      </div>

      {/* Summary */}
      <div className="space-y-3 rounded-lg bg-raised p-3.5 shadow-elev-1">
        {/* Human-readable description, of a schedule that runs */}
        {!validationError && (
          <div className="flex items-center gap-2">
            <Clock className="size-4 text-tertiary" aria-hidden />
            <span className="text-label font-medium text-foreground">{description}</span>
          </div>
        )}

        {/* Next runs */}
        {nextRuns.length > 0 && !validationError && (
          <div className="space-y-1">
            <span className="text-label-sm text-tertiary">{t('cronBuilder.nextRuns')}</span>
            <div className="flex flex-col gap-0.5">
              {(() => {
                const spansYears = nextRuns.length > 1 && nextRuns[0].getFullYear() !== nextRuns[nextRuns.length - 1].getFullYear()
                return nextRuns.map((date, i) => (
                  <span key={i} className="text-label-sm text-secondary tabular-nums">
                    {date.toLocaleDateString(shownLocale('en-US'), {
                      weekday: 'short',
                      month: 'short',
                      day: 'numeric',
                      timeZone: timezone,
                      ...(spansYears && { year: 'numeric' }),
                    })} {date.toLocaleTimeString(shownLocale('en-US'), {
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: false,
                      timeZone: timezone,
                    })}
                  </span>
                ))
              })()}
            </div>
          </div>
        )}

        {/* Timezone */}
        <div className="flex items-center gap-2 text-label-sm text-tertiary">
          <span>{t('automations.labelTimezone')}:</span>
          <span className="font-medium text-secondary">{timezone || t('automations.systemDefault')}</span>
        </div>
      </div>
    </div>
  )
}
