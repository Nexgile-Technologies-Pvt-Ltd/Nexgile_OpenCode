/**
 * WHL-7, on the page **Features** of a project that has none: the way to the one start of a run over the whole product (WHL-6), or, while a run
 * makes its tree or writes, the way to it. Nothing for whoever may not plan a run, and where `specs.full_depth` is off; it asks for nothing then.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SECONDARY_BUTTON_CLASS } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useSetFlag } from '../../shell/flags'
import { ShellLink } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { recoveryPath } from '../paths'
import { isOver } from './model'
import { START_TITLE } from './start-words'

export function WholeProductLink({ org, project, client }: { org: CurrentOrg; project: { id: string; key: string }; client: SpecsClient }) {
  const { t } = useTranslation()
  const isOn = useSetFlag('specs.full_depth', org.orgId)
  const [way, setWay] = useState<'write' | 'see' | null>(null)
  useEffect(() => {
    let isHere = true
    const params = { orgId: org.orgId, projectId: project.id }
    const read = async (): Promise<'write' | 'see' | null> => {
      const runs = await client.call('specs.recovery.list', { params })
      if (runs.items.some((r) => r.way === 'tree' && !isOver(r))) return 'see'
      return runs.enabled && runs.mayPlan && runs.items.every(isOver) ? 'write' : null
    }
    if (isOn) {
      read().then(
        (found) => isHere && setWay(found),
        // the page says all it has to say without it
        () => undefined,
      )
    }
    return () => {
      isHere = false
    }
  }, [client, isOn, org.orgId, project.id])
  if (!isOn || !way) return null
  return (
    <ShellLink href={`${recoveryPath(org.slug, project.key)}${way === 'write' ? '?plan=new' : ''}`} className={`${SECONDARY_BUTTON_CLASS} no-underline`} data-whole-product={way}>
      {t(way === 'write' ? START_TITLE : 'specs.wholeProduct.underWay')}
    </ShellLink>
  )
}
