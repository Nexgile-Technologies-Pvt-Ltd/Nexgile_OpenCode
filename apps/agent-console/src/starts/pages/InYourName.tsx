/** Nothing acts with somebody's rights before they have read that it does. */
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'

interface Named { title: string }
export interface InYourNameProps {
  title: string
  connections: readonly Named[]
  limits: readonly Named[]
  questions: readonly Named[]
  named: readonly Named[]
}

export function InYourName({ title, connections, limits, questions, named }: InYourNameProps) {
  const { t, language } = useTexts()
  const list = (all: readonly Named[]): string => new Intl.ListFormat(language).format(all.map(({ title }) => t('runs.quoted', { text: visible(title) })))
  return (
    <Notice title={title}>
      {connections.length > 0 && <p className="break-words">{t('starts.form.person.access', { names: list(connections) })}</p>}
      {limits.length > 0 && <p className="break-words">{t('starts.form.person.limits', { names: list(limits) })}</p>}
      {questions.length > 0 && <p className="break-words">{t('starts.form.person.questions', { names: list(questions) })}</p>}
      {named.length > 0 && <p className="break-words">{t('starts.form.person.named', { names: list(named) })}</p>}
    </Notice>
  )
}
