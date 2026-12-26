/** Which agents may ask the documents: for parts of them, or for the facts out of them. Without one, nobody uses them. */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { PackageFiles, PackageModel } from '@nexgile/agent-spec/files'
import { SettingsSwitch } from '../../settings/components/SettingsSwitch'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../changes/parts'
import { today } from '../edit/new-things'
import type { Editing } from '../edit/use-editing'
import { CARD, SECTION_TITLE } from '../layout'
import { studioProjectPath } from '../paths'
import { askersOf, letAsk, readsOf, stopAsking, type Asking } from './shelf'

const WORDS = { search: 'studio.documents', facts: 'studio.facts' } as const

export function WhoAsks({ asking, projectId, files, model, editing }: { asking: Asking; projectId: string; files: PackageFiles; model: PackageModel; editing: Editing | null }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const askers = useMemo(() => askersOf(files, model, asking), [files, model, asking])
  const reads = readsOf(model, asking)
  const words = WORDS[asking]
  const turn = (id: string, asks: boolean) => {
    const { agent } = askers.find((one) => one.agent.id === id)!
    if (asks) editing!.run(letAsk(t, files, model, asking, agent, today()), t(`${words}.did.searches`, { agent: agent.title }))
    else editing!.run(stopAsking(model, asking, agent), t(`${words}.did.stopped`, { agent: agent.title }))
  }
  return (
    <section aria-labelledby={`studio-who-${asking}`} className={CARD} data-who-searches={askers.filter(({ asks }) => asks === 'yes').length}>
      <div className="flex min-w-0 flex-col gap-1">
        <h3 id={`studio-who-${asking}`} className={SECTION_TITLE}>{t(`${words}.who.title`)}</h3>
        <p className="text-label-sm text-secondary">{t(askers.length === 0 ? `${words}.who.noAgents` : askers.every(({ asks }) => asks !== 'yes') ? `${words}.who.nobody` : `${words}.who.about`)}</p>
      </div>
      {askers.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col divide-y divide-border">
          {askers.map(({ agent, asks }) => (
            <li key={agent.id} className="flex min-w-0 items-center gap-3 py-2" data-searcher={agent.id} data-searches={asks}>
              <label htmlFor={`${asking}-${agent.id}`} className="flex min-w-0 flex-1 flex-col">
                <span dir="auto" className="font-medium wrap-anywhere">{agent.title}</span>
                {asks === 'not_allowed' && <span className="text-label-sm text-destructive">{t('studio.documents.who.notAllowed')}</span>}
              </label>
              {editing
                ? <SettingsSwitch id={`${asking}-${agent.id}`} checked={asks === 'yes'} disabled={editing.isLocked} onChange={({ target }) => turn(agent.id, target.checked)} />
                : <span className="text-label-sm text-secondary">{t(asks === 'yes' ? 'studio.documents.who.yes' : 'studio.documents.who.no')}</span>}
            </li>
          ))}
        </ul>
      )}
      {askers.some(({ asks }) => asks !== 'no') && reads.every(({ state }) => state !== 'approved') && (
        <p className="text-label-sm text-secondary" data-search-draft="">
          {t(`${words}.who.draft`)} <ShellLink href={studioProjectPath(org.slug, projectId, 'map', { entry: `read/${reads[0]!.id}` })} className={LINK}>{t('studio.documents.who.toMap')}</ShellLink>
        </p>
      )}
    </section>
  )
}
