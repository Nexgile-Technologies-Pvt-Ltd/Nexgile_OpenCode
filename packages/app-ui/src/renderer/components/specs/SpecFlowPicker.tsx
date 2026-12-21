/**
 * Workflow choice for a new feature spec (E5-2, KR-67 / KR-68; E5-6, KR-72): Requirements-First,
 * Design-First (with a High-Level or Low-Level design) or Quick Spec (one pass, no gates).
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'
import type { DesignLevel, SpecFlow } from '@nexgile/shared/specs/flows'

interface Choice<T extends string> {
  value: T
  label: string
  hint: string
}

const CHOICE_COLUMNS = {
  1: 'grid-cols-1',
  2: 'grid-cols-1 @xs:grid-cols-2',
  3: 'grid-cols-1 @sm:grid-cols-3',
}

function ChoiceGroup<T extends string>({ label, value, choices, onChange, disabled, columns = 2 }: {
  columns?: keyof typeof CHOICE_COLUMNS
  label: string
  value: T
  choices: Choice<T>[]
  onChange: (value: T) => void
  disabled?: boolean
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cn('grid gap-2.5', CHOICE_COLUMNS[columns])}>
      {choices.map(choice => {
        const selected = choice.value === value
        return (
          <button
            key={choice.value}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            onClick={() => onChange(choice.value)}
            className={cn(
              'motion-press flex min-w-0 flex-col items-start gap-0.5 rounded-md border px-2.5 py-2 text-start shadow-elev-0',
              'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-60',
              selected ? 'border-accent/40 bg-accent-tint text-accent' : 'border-border hover:bg-fill-hover',
            )}
          >
            <span className="text-label font-medium">{choice.label}</span>
            <span className={cn('text-label-sm', selected ? 'text-accent' : 'text-tertiary')}>{choice.hint}</span>
          </button>
        )
      })}
    </div>
  )
}

/** The flows a new feature spec can use. */
export type FeatureSpecFlow = Extract<SpecFlow, 'requirements-first' | 'design-first' | 'quick'>

export interface SpecFlowPickerProps {
  flow: FeatureSpecFlow
  designLevel: DesignLevel
  onFlowChange: (flow: FeatureSpecFlow) => void
  onDesignLevelChange: (level: DesignLevel) => void
  disabled?: boolean
  stackWorkflow?: boolean
}

export function SpecFlowPicker({ flow, designLevel, onFlowChange, onDesignLevelChange, disabled, stackWorkflow = false }: SpecFlowPickerProps) {
  const { t } = useTranslation()
  return (
    <div className="@container flex flex-col gap-4">
      <ChoiceGroup<FeatureSpecFlow>
        label={t('specs.flow.label')}
        value={flow}
        onChange={onFlowChange}
        disabled={disabled}
        columns={stackWorkflow ? 1 : 3}
        choices={[
          { value: 'requirements-first', label: t('specs.flow.requirementsFirst'), hint: t('specs.flow.requirementsFirstHint') },
          { value: 'design-first', label: t('specs.flow.designFirst'), hint: t('specs.flow.designFirstHint') },
          // E5-6: requirements, design and tasks in one pass, no approval gates
          { value: 'quick', label: t('specs.flow.quick'), hint: t('specs.flow.quickHint') },
        ]}
      />
      {flow === 'design-first' && (
        <ChoiceGroup<DesignLevel>
          label={t('specs.designLevel.label')}
          value={designLevel}
          onChange={onDesignLevelChange}
          disabled={disabled}
          choices={[
            { value: 'high-level', label: t('specs.designLevel.highLevel'), hint: t('specs.designLevel.highLevelHint') },
            { value: 'low-level', label: t('specs.designLevel.lowLevel'), hint: t('specs.designLevel.lowLevelHint') },
          ]}
        />
      )}
    </div>
  )
}
