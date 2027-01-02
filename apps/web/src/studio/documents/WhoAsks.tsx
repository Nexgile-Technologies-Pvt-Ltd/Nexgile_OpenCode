/** Which agents may ask the documents: for parts of them, or for the facts out of them. Without one, nobody uses them. */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { PackageFiles, PackageModel } from '@nexgile/agent-spec/files'
import { SettingsSwitch } from '../../settings/components/SettingsSwitch'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../changes/parts'
import { startsOn } from '../edit/new-things'
import type { Editing } from '../edit/use-editing'
import { CARD, SECTION_TITLE } from '../layout'
import { studioProjectPath } from '../paths'
import { askersOf, letAsk, readsOf, stopAsking, type Asking } from './shelf'

/** Whole keys: the build gives the pages of Studio only the texts that their code names (build/locale-split.ts). */
const WORDS = {
  search: { searches: 'studio.documents.did.searches', stopped: 'studio.documents.did.stopped', title: 'studio.documents.who.title', about: 'studio.documents.who.about', draft: 'studio.documents.who.draft', nobody: 'studio.documents.who.nobody', noAgents: 'studio.documents.who.noAgents' },
  facts: { searches: 'studio.facts.did.searches', stopped: 'studio.facts.did.stopped', title: 'studio.facts.who.title', about: 'studio.facts.who.about', draft: 'studio.facts.who.draft', nobody: 'studio.facts.who.nobody', noAgents: 'studio.facts.who.noAgents' },
} as const

export function WhoAsks({ asking, projectId, files, model, editing }: { asking: Asking; projectId: string; files: PackageFiles; model: PackageModel; editing: Editing | null }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const askers = useMemo(() => askersOf(files, model, asking), [files, model, asking])
  const reads = readsOf(model, asking)
  const words = WORDS[asking]
  const turn = (id: string, asks: boolean) => {
    const { agent } = askers.find((one) => one.agent.id === id)!
    if (asks) editing!.run(letAsk(t, files, model, asking, agent, startsOn(files)), t(words.searches, { agent: agent.title }))
    else editing!.run(stopAsking(model, asking, agent), t(words.stopped, { agent: agent.title }))
  }
  return (
    <section aria-labelledby={`studio-who-${asking}`} className={CARD} data-who-searches={askers.filter(({ asks }) => asks === 'yes').length}>
      <div className="flex min-w-0 flex-col gap-1">
        <h3 id={`studio-who-${asking}`} className={SECTION_TITLE}>{t(words.title)}</h3>
        <p className="text-label-sm text-secondary">{t(askers.length === 0 ? words.noAgents : askers.every(({ asks }) => asks !== 'yes') ? words.nobody : words.about)}</p>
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
          {t(words.draft)} <ShellLink href={studioProjectPath(org.slug, projectId, 'map', { entry: `read/${reads[0]!.id}` })} className={LINK}>{t('studio.documents.who.toMap')}</ShellLink>
        </p>
      )}
    </section>
  )
}
