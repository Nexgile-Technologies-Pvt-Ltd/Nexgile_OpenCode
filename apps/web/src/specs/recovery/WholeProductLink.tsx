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

/** `write`: a run over the whole product can be started; `see`: one makes its tree or writes. `hasCode`: a repository is connected, asked for only where nothing runs. */
export interface WholeWay {
  way: 'write' | 'see'
  hasCode: boolean
}

/** What an empty page offers for the whole product; null: nothing. Undefined while it is asked. */
export function useWholeWay(client: SpecsClient, { orgId, projectId }: { orgId: string; projectId: string }, isAsked: boolean, withCode = false): WholeWay | null | undefined {
  const [found, setFound] = useState<WholeWay | null | undefined>(undefined)
  useEffect(() => {
    let isHere = true
    const params = { orgId, projectId }
    const read = async (): Promise<WholeWay | null> => {
      const runs = await client.call('specs.recovery.list', { params })
      if (runs.items.some((r) => r.way === 'tree' && !isOver(r))) return { way: 'see', hasCode: false }
      if (!runs.enabled || !runs.mayPlan || !runs.items.every(isOver)) return null
      return { way: 'write', hasCode: withCode && (await client.call('specs.repositories.list', { params, query: { limit: 1 } })).items.length > 0 }
    }
    if (isAsked) {
      read().then(
        (now) => isHere && setFound(now),
        // the page says all it has to say without it
        () => isHere && setFound(null),
      )
    }
    return () => {
      isHere = false
    }
  }, [client, isAsked, orgId, projectId, withCode])
  return isAsked ? found : null
}

export function WholeProductLink({ org, project, client }: { org: CurrentOrg; project: { id: string; key: string }; client: SpecsClient }) {
  const { t } = useTranslation()
  const way = useWholeWay(client, { orgId: org.orgId, projectId: project.id }, useSetFlag('specs.full_depth', org.orgId))?.way
  if (!way) return null
  return (
    <ShellLink href={`${recoveryPath(org.slug, project.key)}${way === 'write' ? '?plan=new' : ''}`} className={`${SECONDARY_BUTTON_CLASS} no-underline`} data-whole-product={way}>
      {t(way === 'write' ? START_TITLE : 'specs.wholeProduct.underWay')}
    </ShellLink>
  )
}
