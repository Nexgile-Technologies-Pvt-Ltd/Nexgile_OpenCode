/** A problem of the Agents pages: with a link to the usage page when a limit of the plan is the reason. */
import { useTranslation } from 'react-i18next'
import { RequestError } from '../../notifications/RequestError'
import { Notice } from '../../pages/page-parts'
import { navigateShell } from '../../shell/router'
import type { AgentsProblem } from './agents-errors'
import { usagePath } from './agents-model'

export function ProblemNotice({ problem, orgSlug, inline = false }: { problem: AgentsProblem; orgSlug: string; inline?: boolean }) {
  const { t } = useTranslation()
  if (!inline && !problem.usageLink) return <RequestError problem={problem} />
  return (
    <Notice>
      {t(problem.key, problem.values)}
      {problem.usageLink && (
        <>
          {' '}
          <a href={usagePath(orgSlug)} onClick={(event) => { event.preventDefault(); navigateShell(usagePath(orgSlug)) }} className="underline">
            {t('cloud.agents.quota.usageLink')}
          </a>
        </>
      )}
    </Notice>
  )
}
