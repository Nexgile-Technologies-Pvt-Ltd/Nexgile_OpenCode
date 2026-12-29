/** The repositories of the project that no work is offered in, because they are archived on their Git host: otherwise somebody looks for them in vain. */
import { useTranslation } from 'react-i18next'
import { someOf } from '../some-of'

export function ArchivedRepositories({ names }: { names: readonly string[] }) {
  const { t } = useTranslation()
  return <span className="[overflow-wrap:anywhere]" data-run-archived="">{t('specs.cloudRun.dialog.archived', { count: names.length, names: someOf(names, t) })}</span>
}
