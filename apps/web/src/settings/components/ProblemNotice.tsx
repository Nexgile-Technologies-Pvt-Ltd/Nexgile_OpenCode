/**
 * A settings page's refusal (`SettingsProblem`) as a message box: its words, and for a quota the link to the usage
 * page (`/o/<slug>/settings/usage`, WEB-18; WEB-01's placeholder until it lands). A 401 (`silent`) shows nothing:
 * the session already shows what happens next.
 */
import { useTranslation } from 'react-i18next'
import { RequestError } from '../../notifications/RequestError'
import { Notice } from '../../pages/page-parts'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { navigateShell } from '../../shell/router'
import { settingsPath } from '../registry'
import type { SettingsProblem } from '../settings-errors'

export function ProblemNotice({ problem, id, inline = false }: { problem: SettingsProblem | null; id?: string; inline?: boolean }) {
  const { t } = useTranslation()
  // a dialog of a page outside of an organisation has none, such as the operators' page of the hosted Runtimes
  const org = useOptionalCurrentOrg()
  if (!problem || problem.silent) return null
  if (!inline && !id && !problem.usageLink && !problem.fields) return <RequestError problem={problem} />
  const usage = org && settingsPath(org.slug, 'usage')
  return (
    <Notice id={id}>
      {t(problem.key, problem.values)}
      {problem.usageLink && usage && (
        <>
          {' '}
          <a
            href={usage}
            className="font-medium underline"
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
              event.preventDefault()
              navigateShell(usage)
            }}
          >
            {t('web.settings.usageLink')}
          </a>
        </>
      )}
    </Notice>
  )
}
