/**
 * What a file of feature flags says (DBR-5), and what only a person knows of it: which environments customers use, and of
 * which one the states are when the file does not say it. Shown in the import in the place of the columns, which are always
 * the same five.
 */
import { useTranslation } from 'react-i18next'
import { CONFIG_TABLE_LIMITS, type CheckedConfigTable, type CheckedFlags } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { Notice, TextField } from '../../pages/page-parts'
import { TYPED, type ImportForm } from './model'

export interface FlagChoicesProps {
  id: string
  checked: CheckedConfigTable
  facts: CheckedFlags
  form: ImportForm
  disabled: boolean
  faults: { environment: string | null; live: string | null }
  onChange(form: ImportForm): void
}

export function FlagChoices({ id, checked, facts, form, disabled, faults, onChange }: FlagChoicesProps) {
  const { t } = useTranslation()
  const { on, off, share, rule, unknown } = facts.states
  // the one that is written here stands among those of the file, under its name as it is typed
  const environments = [...facts.environments.map((name) => ({ value: name, name })), ...(facts.needsEnvironment ? [{ value: TYPED, name: form.environment.trim() }] : [])]
  return (
    <>
      <p className="text-label-sm" data-config-flag-states="">
        {t('specs.configTables.flags.states', { on: formatNumber(on), off: formatNumber(off), share: formatNumber(share), rule: formatNumber(rule), unknown: formatNumber(unknown) })}
      </p>
      {unknown > 0 && <Notice tone="info"><span data-config-flags-unknown={unknown}>{t('specs.configTables.flags.unknownHint', { count: unknown, states: formatNumber(unknown) })}</span></Notice>}
      {facts.unreadDays > 0 && <Notice tone="info"><span data-config-flags-days={facts.unreadDays}>{t('specs.configTables.flags.unreadDays', { count: facts.unreadDays, days: formatNumber(facts.unreadDays) })}</span></Notice>}
      {checked.columns.some((c) => c.found !== null && c.leave) && <Notice tone="info"><span data-config-flags-remarks="">{t('specs.configTables.flags.remarksOut')}</span></Notice>}
      {facts.needsEnvironment && (
        <TextField
          id={`${id}-environment`}
          label={t('specs.configTables.flags.environment')}
          hint={t(facts.environments.length === 0 ? 'specs.configTables.flags.environmentHint' : 'specs.configTables.flags.environmentHintSome')}
          error={faults.environment}
          value={form.environment}
          maxLength={CONFIG_TABLE_LIMITS.environmentChars}
          disabled={disabled}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          onChange={(event) => onChange({ ...form, environment: event.target.value })}
          data-config-environment=""
        />
      )}
      <fieldset className="flex min-w-0 flex-col gap-2" data-config-live={form.live.length}>
        <legend className="text-label-sm font-medium">{t('specs.configTables.flags.live')}</legend>
        <p className="text-label-sm text-foreground/70">{t('specs.configTables.flags.liveHint')}</p>
        {faults.live && <p id={`${id}-live`} tabIndex={-1} role="alert" className="text-label-sm text-destructive" data-config-fault="live">{faults.live}</p>}
        <ul className="flex min-w-0 flex-col gap-1">
          {environments.map(({ value, name }) => (
            <li key={value === TYPED ? 'typed' : `file/${value}`}>
              <label className="flex w-fit min-w-0 items-center gap-2 text-label-sm">
                <input
                  type="checkbox"
                  className="size-4 shrink-0"
                  checked={form.live.includes(value)}
                  disabled={disabled}
                  onChange={(event) => onChange({ ...form, live: event.target.checked ? [...form.live, value] : form.live.filter((one) => one !== value) })}
                  data-config-live-environment={name}
                />
                <bdi className="min-w-0 wrap-anywhere">{name || t('specs.configTables.flags.environmentNone')}</bdi>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
    </>
  )
}
