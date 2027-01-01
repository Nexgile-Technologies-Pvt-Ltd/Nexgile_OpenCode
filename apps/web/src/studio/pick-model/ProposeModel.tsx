/** On the form of an agent (BLD-2): the way to the proposal of a model, and a hint when a cheaper one did as well in the last tests. */
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { Lightbulb } from 'lucide-react'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ShellLink } from '../../shell/ShellLink'
import { PANEL_BUTTON } from '../edit/panel'
import type { StudioClient } from '../home-store'
import { useKept } from '../tests/use-kept'
import { Hint } from './IntoDraft'
import { modelPath } from './place'

export default function ProposeModel({ projectId, agent, version, client = platform }: { projectId: string; agent: string; version: number; client?: StudioClient }) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- another version can have other agents and other tests
  const ask = useCallback((signal: AbortSignal) => client.call('studio.modelChoice.hints', { params: { orgId, projectId } }, { signal }), [client, orgId, projectId, version])
  // nobody waits for it: when it cannot be read, there is no hint
  const hint = useKept(ask).value?.hints.find((one) => one.agent.id === agent)
  const href = modelPath(slug, projectId, agent)
  return (
    <div className="flex min-w-0 flex-col items-start gap-2" data-propose-model={agent}>
      <ShellLink href={href} className={PANEL_BUTTON} data-to-model=""><Lightbulb aria-hidden="true" className="size-4 shrink-0" />{t('studio.pick.propose')}</ShellLink>
      {hint && <Hint hint={hint} href={href} isHere />}
    </div>
  )
}
