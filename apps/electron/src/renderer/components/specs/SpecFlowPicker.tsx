/**
 * Workflow choice for a new feature spec (E5-2, KR-67 / KR-68): Requirements-First or
 * Design-First, and for Design-First a High-Level or Low-Level design.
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

function ChoiceGroup<T extends string>({ label, value, choices, onChange, disabled }: {
  label: string
  value: T
  choices: Choice<T>[]
  onChange: (value: T) => void
  disabled?: boolean
}) {
  return (
    <div role="radiogroup" aria-label={label} className="grid grid-cols-2 gap-1.5">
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
              'motion-press flex flex-col items-start gap-0.5 rounded-md px-2.5 py-2 text-left shadow-elev-0',
              'hover:bg-fill-hover disabled:pointer-events-none disabled:opacity-60',
              selected && 'bg-accent-tint text-accent hover:bg-accent-tint',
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

/** The flows a new feature spec can use (Quick Spec joins in E5-6). */
export type FeatureSpecFlow = Extract<SpecFlow, 'requirements-first' | 'design-first'>

export interface SpecFlowPickerProps {
  flow: FeatureSpecFlow
  designLevel: DesignLevel
  onFlowChange: (flow: FeatureSpecFlow) => void
  onDesignLevelChange: (level: DesignLevel) => void
  disabled?: boolean
}

export function SpecFlowPicker({ flow, designLevel, onFlowChange, onDesignLevelChange, disabled }: SpecFlowPickerProps) {
  const { t } = useTranslation()
  return (
    <div className="space-y-1.5">
      <ChoiceGroup<FeatureSpecFlow>
        label={t('specs.flow.label')}
        value={flow}
        onChange={onFlowChange}
        disabled={disabled}
        choices={[
          { value: 'requirements-first', label: t('specs.flow.requirementsFirst'), hint: t('specs.flow.requirementsFirstHint') },
          { value: 'design-first', label: t('specs.flow.designFirst'), hint: t('specs.flow.designFirstHint') },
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
