/** Small pieces that the pages of ORG-1 have in common. */
import { useTranslation } from 'react-i18next'
import { Users } from 'lucide-react'
import { initialsOf } from '../../initials'
import { RequestError } from '../../notifications/RequestError'
import { Notice } from '../../pages/page-parts'
import { accessProblem } from './access-words'

/** The first letters of a person, or a sign for a group. */
export function Avatar({ name, isGroup = false }: { name: string; isGroup?: boolean }) {
  return (
    <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-full bg-accent-tint text-label-sm font-semibold text-accent">
      {isGroup ? <Users className="size-4" /> : initialsOf(name)}
    </span>
  )
}

/** Why something did not work: a sentence in the page, and a lost connection as everywhere else. */
export function Refused({ error }: { error: unknown }) {
  const { t } = useTranslation()
  if (error === null) return null
  const problem = accessProblem(t, error)
  if (problem.isRefusal) return <Notice><p data-access-refused={problem.key}>{t(problem.key, problem.values)}</p></Notice>
  return problem.silent ? null : <RequestError problem={problem} />
}
