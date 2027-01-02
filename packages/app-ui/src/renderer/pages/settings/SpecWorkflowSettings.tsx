/**
 * New spec workflow (the Coding Agent's `specDefaultWorkflow`, #366; default "Ask"): the workflow
 * a new feature spec follows when the request names none. Spec mode reads it every turn
 * ("# Spec Workflow"), and the spec a Spec chat's first message starts uses it. App-wide.
 */

import * as React from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { SettingsRadioCard, SettingsRadioGroup, SettingsSection } from '@/components/settings'

type Workflow = 'ask' | 'requirements-first' | 'design-first' | 'quick'

const OPTIONS: Array<{ value: Workflow; key: string }> = [
  { value: 'ask', key: 'ask' },
  { value: 'requirements-first', key: 'requirementsFirst' },
  { value: 'design-first', key: 'designFirst' },
  { value: 'quick', key: 'quick' },
]

export function SpecWorkflowSettings() {
  const { t } = useTranslation()
  const [workflow, setWorkflow] = useState<Workflow | null>(null)

  useEffect(() => {
    let cancelled = false
    void window.electronAPI.getSpecDefaultWorkflow().then(value => { if (!cancelled) setWorkflow(value) })
    return () => { cancelled = true }
  }, [])

  const change = async (value: Workflow) => {
    const previous = workflow
    setWorkflow(value)
    try {
      await window.electronAPI.setSpecDefaultWorkflow(value)
    } catch (error) {
      setWorkflow(previous)
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  return (
    <SettingsSection title={t('settings.specWorkflow.title')} description={t('settings.specWorkflow.description')}>
      <div data-testid="spec-workflow-setting" data-value={workflow ?? ''}>
        <SettingsRadioGroup label={t('settings.specWorkflow.title')} value={workflow ?? 'ask'} onValueChange={value => void change(value as Workflow)}>
          {OPTIONS.map(option => (
            <SettingsRadioCard
              key={option.value}
              value={option.value}
              disabled={!workflow}
              label={t(`settings.specWorkflow.${option.key}`)}
              description={t(`settings.specWorkflow.${option.key}Desc`)}
            />
          ))}
        </SettingsRadioGroup>
      </div>
    </SettingsSection>
  )
}
