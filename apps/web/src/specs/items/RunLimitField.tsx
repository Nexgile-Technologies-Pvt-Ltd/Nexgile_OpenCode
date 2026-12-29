/**
 * The limit of a run in the cloud, in US dollars: the agent stops there and asks. It counts what the model costs, so without a price of the
 * model it stops nothing. Then no field stands there that would do nothing, but that the run has no limit, and where a price is entered.
 */
import { useTranslation } from 'react-i18next'
import type { CloudRunOptions, ModelWord } from '@nexgile/platform-client'
import { TextField } from '../../pages/page-parts'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { mayConnect } from '../agent/missing-ai'
import { ShellLink } from '../components/parts'
import { isWithoutPrice } from '../model-words/model-words'
import type { SpecsProblem } from '../specs-errors'

export function RunHasNoLimit() {
  const { t } = useTranslation()
  const org = useOptionalCurrentOrg()
  return (
    <p className="text-label-sm" data-run-no-limit="">
      {t('specs.cloudRun.simple.limitWithoutPrice')}
      {org && mayConnect(org) && <> <ShellLink href={`/o/${encodeURIComponent(org.slug)}/settings/ai`} className="whitespace-nowrap underline underline-offset-2">{t('specs.agent.setup.openSettings')}</ShellLink></>}
    </p>
  )
}

export function RunLimitField({ id, options, model, label, hint, value, problem, onChange }: {
  id: string
  options: Pick<CloudRunOptions, 'withoutPrice'>
  /** The word that is chosen now. */
  model: ModelWord | null
  label: string
  hint: string
  value: string
  problem: SpecsProblem | null
  onChange(value: string): void
}) {
  const { t } = useTranslation()
  // a limit that was refused stays where it can be put right
  if (!problem && isWithoutPrice(options, model)) return <RunHasNoLimit />
  return (
    <TextField
      id={id}
      label={label}
      hint={hint}
      error={problem ? t(problem.key, problem.values) : null}
      value={value}
      inputMode="decimal"
      autoComplete="off"
      onChange={(event) => onChange(event.target.value)}
      data-run-field="budget"
    />
  )
}
