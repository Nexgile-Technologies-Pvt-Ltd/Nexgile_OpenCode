/** CWK-8: at the end of a run, and after its merge: which item would be next, why, and the press that asks whether to start it. */
import { useTranslation } from 'react-i18next'
import type { CloudRun, SpecProjectDetail, WorkItemNext } from '@nexgile/platform-client'
import { isActiveCloudRunStatus } from '@nexgile/platform-client'
import { SecondaryButton } from '../../../pages/page-parts'
import type { CurrentOrg } from '../../../shell/OrgRoute'
import { useWayFromHere } from '../../../shell/router'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { cloudRunPath } from '../../paths'
import { ItemLink } from '../ItemLink'
import { itemRights } from '../model'
import { NextItem, saysNext } from './NextItem'
import { whyWords } from './next-words'
import { useNextAnswer, useNextRun } from './use-next'

export function NextAfterRun({ client, org, project, run, seen }: { client: SpecsClient; org: CurrentOrg; project: SpecProjectDetail; run: CloudRun; /** Another one: it is asked again. */ seen: string }) {
  const leadOn = useWayFromHere()
  const answer = useNextAnswer(client, org.orgId, isActiveCloudRunStatus(run.status) || project.switchedOff ? null : project.id, seen)
  const { isAsking, start, dialog } = useNextRun({ client, org, project, onStarted: (itemKey, started) => leadOn(cloudRunPath(org.slug, project.key, itemKey, started.id)) })
  return (
    <>
      {answer && saysNext(answer.next) && <NextLine org={org} project={project} next={answer.next} isAsking={isAsking} onBuild={() => start()} />}
      {dialog}
    </>
  )
}

/** The line as data (unit tests render it with `react-dom/server`). */
export function NextLine({ org, project, next, isAsking, onBuild }: { org: CurrentOrg; project: SpecProjectDetail; next: WorkItemNext; isAsking: boolean; onBuild(): void }) {
  const { t, i18n } = useTranslation()
  const { item } = next
  const canBuild = itemRights(project.allowed).edit
  if (!item) return <div className="run-next"><NextItem orgSlug={org.slug} projectKey={project.key} next={next} canBuild={canBuild} isAsking={isAsking} onBuild={onBuild} /></div>
  return (
    <div className="run-next" data-run-next={item.key}>
      <p className="min-w-0 flex-1 basis-64">
        <ItemLink orgSlug={org.slug} projectKey={project.key} itemKey={item.key} className="font-medium underline underline-offset-2">{t('specs.next.after', { key: item.key })}</ItemLink>
        {': '}<span dir="auto">{item.title}</span>
        <span className="block text-foreground/70">{whyWords(item, t, i18n.language || 'en')}</span>
      </p>
      {canBuild && (
        <SecondaryButton onClick={() => { if (!isAsking) onBuild() }} aria-disabled={isAsking} aria-busy={isAsking || undefined} className="h-8 !px-3 text-label-sm pointer-coarse:h-11" data-run-next-start="">
          {t('specs.next.start', { key: item.key })}
        </SecondaryButton>
      )}
    </div>
  )
}
