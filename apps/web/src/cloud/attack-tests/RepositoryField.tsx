/** Which repository the app at an address is built from (SCN-6): what a run shows becomes a finding of it. */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Labelled } from '../Labelled'
import { FIELD } from '../looks'
import { repositoriesOf, type RepositoryChoice } from '../repositories'
import type { AttackTestsClient } from './use-attack-tests'

/** The repositories this person may choose from; null until they are read, and when they cannot be read. */
export function useChoices(client: AttackTestsClient, orgId: string, isAsked: boolean): readonly RepositoryChoice[] | null {
  const [choices, setChoices] = useState<readonly RepositoryChoice[] | null>(null)
  useEffect(() => {
    if (!isAsked) return
    const stop = new AbortController()
    repositoriesOf(client, orgId, stop.signal).then(setChoices, () => {})
    return () => stop.abort()
  }, [client, orgId, isAsked])
  return choices
}

export function RepositoryField({ id, choices, chosen, disabled, onChoose }: {
  id: string
  choices: readonly RepositoryChoice[] | null
  /** The one that is chosen now, which need not be among the choices. */
  chosen: { id: string; name: string } | null
  disabled: boolean
  onChoose(repositoryId: string | null): void
}) {
  const { t } = useTranslation()
  const isListed = chosen === null || choices?.some((one) => one.id === chosen.id)
  return (
    <Labelled id={id} label={t('web.attackTests.repository.label')} hint={t('web.attackTests.repository.hint')}>
      <select id={id} aria-describedby={`${id}-hint`} value={chosen?.id ?? ''} disabled={disabled || choices === null} onChange={({ target }) => onChoose(target.value || null)} className={`${FIELD} h-9 w-full max-w-md`} data-repository="">
        <option value="">{t('web.attackTests.repository.none')}</option>
        {!isListed && <option value={chosen!.id}>{chosen!.name}</option>}
        {choices?.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
      </select>
    </Labelled>
  )
}
