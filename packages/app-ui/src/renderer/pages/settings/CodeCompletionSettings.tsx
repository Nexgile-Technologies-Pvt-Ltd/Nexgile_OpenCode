/**
 * Settings > AI > Suggestions while typing (SHW-7): on or off, the model, what a person may use in a day, comments, and what this person turned off for
 * themselves. In a cloud workspace its owner sets the first four for everybody; where nothing can be suggested the section says why.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { CODE_COMPLETION_LIMITS as LIMITS, type CodeCompletionSettings as Settings } from '@nexgile/shared/protocol'
import { Button } from '@/components/ui/button'
import { SettingsCard, SettingsInput, SettingsMenuSelectRow, SettingsRow, SettingsSection, SettingsToggle } from '@/components/settings'
import { languageName } from '@/components/app-shell/status-bar-state'
import { amountOf } from '@/components/automations/task-limit-fields'
import { changeOwnChoice, changeSuggestions, CODE_COMPLETION_FEATURE, readSuggestions, useSuggestions } from '@/code-completion/store'
import { useFeatureOn, useHostCapabilities, useRoleAllows } from '@/host'
import { ipcErrorMessage } from '@/lib/ipc-error'

export interface ModelChoice {
  connection: string
  connectionName: string
  model: string
  name: string
}

const FAST = 'fast'
const keyOf = ({ connection, model }: { connection: string; model: string }) => JSON.stringify([connection, model])

/** "2.50" and "2,50"; null: no amount that can be set. */
export function dayAmount(typed: string): number | null {
  const text = typed.trim().replace(',', '.')
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(text)) return null
  const usd = Number(text)
  return usd >= 0.01 && usd <= LIMITS.mostDayUsd ? usd : null
}

export function CodeCompletionSettings({ models }: { models: readonly ModelChoice[] }) {
  const { t, i18n } = useTranslation()
  const isOn = useFeatureOn(CODE_COMPLETION_FEATURE)
  const mayAsk = useRoleAllows('workbench:completeCode')
  const mayChange = useRoleAllows('settings:setCodeCompletion')
  const isCloud = useHostCapabilities().kind === 'web'
  const { state, hasFailed, own } = useSuggestions()
  const [typed, setTyped] = React.useState<string | null>(null)
  const [problem, setProblem] = React.useState<string | null>(null)
  React.useEffect(() => {
    if (isOn) void readSuggestions()
  }, [isOn])
  if (!isOn) return null

  const amount = (usd: number) => amountOf(usd, i18n.language)
  const change = async (changes: Partial<Settings>) => {
    setProblem(null)
    try {
      await changeSuggestions(changes)
    } catch (error) {
      setProblem(ipcErrorMessage(error))
    }
  }
  const setDay = () => {
    if (typed === null || !state) return
    const usd = dayAmount(typed)
    if (usd === null) return
    setTyped(null)
    if (usd !== state.dayUsd) void change({ dayUsd: usd })
  }
  const isWrong = typed !== null && dayAmount(typed) === null
  const note = !state ? null
    : !mayAsk ? t('settings.ai.suggest.mayNot')
      : state.isOn && !state.model ? t('settings.ai.suggest.noModel')
        : state.trouble === 'dayLimit' ? t('workbench.suggest.dayLimit', { amount: amount(state.dayUsd) })
          : isCloud && !mayChange ? t('settings.ai.suggest.ownerSets') : null

  return (
    <SettingsSection title={t('workbench.suggest.title')} description={t('settings.ai.suggest.description')}>
      {note && <p role="status" className="pb-2 text-label-sm text-secondary">{note}</p>}
      {problem && <p role="alert" className="pb-2 text-label-sm text-destructive">{t('settings.ai.suggest.notSaved', { error: problem })}</p>}
      <SettingsCard>
        {!state ? (
          <SettingsRow label={hasFailed ? t('settings.ai.suggest.notRead') : t('workbench.loading')}>
            {hasFailed && <Button size="md" variant="secondary" onClick={() => { void readSuggestions() }}>{t('browser.edits.tryAgain')}</Button>}
          </SettingsRow>
        ) : (
          <>
            <SettingsToggle
              label={t('settings.ai.suggest.on')}
              description={t(isCloud ? 'settings.ai.suggest.onDescCloud' : 'settings.ai.suggest.onDesc')}
              checked={state.isOn}
              disabled={!mayChange}
              onCheckedChange={is => { void change({ isOn: is }) }}
            />
            {state.isOn && (
              <>
                <SettingsMenuSelectRow
                  label={t('settings.ai.model')}
                  description={t('settings.ai.suggest.modelDesc')}
                  value={state.chosen ? keyOf(state.chosen) : FAST}
                  disabled={!mayChange}
                  onValueChange={(value) => {
                    const chosen = models.find(one => keyOf(one) === value)
                    void change({ chosen: chosen ? { connection: chosen.connection, model: chosen.model } : null })
                  }}
                  options={[
                    { value: FAST, label: t('settings.ai.suggest.fast'), description: !state.chosen && state.model ? state.model.name : t('settings.ai.suggest.fastDesc') },
                    ...models.map(one => ({ value: keyOf(one), label: one.name, description: one.connectionName })),
                  ]}
                  menuWidth={300}
                />
                <SettingsInput
                  inCard
                  label={t('settings.ai.suggest.day')}
                  description={t('settings.ai.suggest.dayDesc', { amount: amount(state.todayUsd) })}
                  value={typed ?? amount(state.dayUsd)}
                  disabled={!mayChange}
                  onChange={setTyped}
                  onBlur={setDay}
                  onKeyDown={(event) => { if (event.key === 'Enter') setDay() }}
                  error={isWrong ? t('settings.ai.suggest.dayWrong', { most: amount(LIMITS.mostDayUsd) }) : undefined}
                />
                <SettingsToggle
                  label={t('settings.ai.suggest.comments')}
                  description={t('settings.ai.suggest.commentsDesc')}
                  checked={state.inComments}
                  disabled={!mayChange}
                  onCheckedChange={is => { void change({ inComments: is }) }}
                />
                {mayAsk && (
                  <SettingsToggle
                    label={t('settings.ai.suggest.forMe')}
                    description={t('settings.ai.suggest.forMeDesc')}
                    checked={!own.isOff}
                    onCheckedChange={is => changeOwnChoice({ isOff: !is })}
                  />
                )}
                {mayAsk && own.offFor.length > 0 && (
                  <SettingsRow label={t('settings.ai.suggest.offIn', { languages: new Intl.ListFormat(i18n.language).format(own.offFor.map(languageName)) })}>
                    <Button size="md" variant="secondary" onClick={() => changeOwnChoice({ offFor: [] })}>{t('settings.ai.suggest.onAgain')}</Button>
                  </SettingsRow>
                )}
              </>
            )}
          </>
        )}
      </SettingsCard>
    </SettingsSection>
  )
}
