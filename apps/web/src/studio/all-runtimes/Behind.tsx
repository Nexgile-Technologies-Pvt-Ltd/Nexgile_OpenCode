/** The two lists below the table: the agents that nobody answers for, and the places that do not have the newest release. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioAllRuntimes } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { ShellLink } from '../../shell/ShellLink'
import { CARD, SECTION_TITLE } from '../layout'
import { studioAgentPath, studioContentRulesPath, studioProjectPath } from '../paths'
import { placeWords } from './words'

const TO = 'inline-flex min-h-6 min-w-0 items-center font-medium wrap-anywhere hover:text-accent'
const BESIDE = 'min-w-0 text-secondary wrap-anywhere'

function Part({ name, title, none, more, children }: { name: string; title: string; none: string | null; more: string | null; children: ReactNode }) {
  const id = `all-runtimes-${name}`
  return (
    <section aria-labelledby={id} className={CARD} data-part={name}>
      <h2 id={id} className={SECTION_TITLE}>{title}</h2>
      {none ? <p className="text-label-sm text-secondary" data-part-none="">{none}</p> : <ul role="list" className="flex min-w-0 flex-col text-label-sm">{children}</ul>}
      {more && <p className="text-label-sm text-secondary" data-part-more="">{more}</p>}
    </section>
  )
}
const Line = ({ name, children }: { name: string; children: ReactNode }) => (
  <li className="grid min-w-0 gap-x-4 gap-y-0.5 border-t border-border py-2.5 first:border-t-0 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]" data-part-line={name}>{children}</li>
)
const moreWords = (t: TFunction, count: number): string => t('studio.agents.more', { count, number: formatNumber(count) })

export function Nobody({ page: { sums, nobody, moreNobody }, orgSlug, seesAll, hasRegistry }: { page: StudioAllRuntimes; orgSlug: string; seesAll: boolean; hasRegistry: boolean }) {
  const { t } = useTranslation()
  const isNoneAtWork = sums.agents.value === 0 && sums.agents.without === 0
  return (
    <Part name="nobody" title={t('studio.allRuntimes.nobody.title')} none={nobody.length === 0 ? t(isNoneAtWork ? 'studio.allRuntimes.nobody.noAgent' : seesAll ? 'studio.allRuntimes.nobody.none' : 'studio.allRuntimes.nobody.noneSeen') : null} more={moreNobody > 0 ? moreWords(t, moreNobody) : null}>
      {nobody.map(({ project, package: name, id, title, places, morePlaces, lastRelease }) => (
        <Line key={`${project?.id ?? ''} ${name} ${id}`} name={id}>
          <div className="min-w-0">
            {project
              ? <ShellLink href={hasRegistry ? studioAgentPath(orgSlug, project.id, id) : studioProjectPath(orgSlug, project.id)} dir="auto" className={TO}>{written(title ?? id)}</ShellLink>
              : <span dir="auto" className="font-medium wrap-anywhere">{written(id)}</span>}
            <span dir="auto" className={`block ${BESIDE}`}>{written(project?.title ?? name)}</span>
          </div>
          <div className={BESIDE}>
            <span className="block">{t('studio.allRuntimes.nobody.where', { places: [...places.map((place) => placeWords(t, place)), ...(morePlaces > 0 ? [moreWords(t, morePlaces)] : [])].join(', ') })}</span>
            <span className="block" data-last-release={lastRelease?.version ?? ''}>
              {lastRelease === null
                ? t(project ? 'studio.allRuntimes.nobody.noRelease' : 'studio.allRuntimes.nobody.noProject')
                : t(lastRelease.by && !lastRelease.hasLeft ? 'studio.allRuntimes.nobody.release' : 'studio.allRuntimes.nobody.releaseLeft', { version: lastRelease.version, when: formatDate(lastRelease.at), who: written(lastRelease.by?.name ?? t('studio.registry.unnamed')) })}
            </span>
          </div>
        </Line>
      ))}
    </Part>
  )
}

export function Behind({ page: { behind, moreBehind, rulesBehind }, orgSlug, seesAll, hasRules }: { page: StudioAllRuntimes; orgSlug: string; seesAll: boolean; hasRules: boolean }) {
  const { t } = useTranslation()
  return (
    <Part name="behind" title={t('studio.allRuntimes.behind.title')} none={behind.length === 0 && !rulesBehind ? t(seesAll ? 'studio.allRuntimes.behind.none' : 'studio.allRuntimes.behind.noneSeen') : null} more={moreBehind > 0 ? moreWords(t, moreBehind) : null}>
      {behind.map(({ project, package: name, newest, newestAt, places, morePlaces }) => (
        <Line key={project.id} name={name}>
          <div className="min-w-0">
            <ShellLink href={studioProjectPath(orgSlug, project.id, 'releases')} dir="auto" className={TO}>{written(project.title)}</ShellLink>
            <span className={`block ${BESIDE}`} data-newest={newest}>{t('studio.allRuntimes.behind.newest', { version: newest, when: formatDate(newestAt) })}</span>
          </div>
          <ul role="list" className={BESIDE}>
            {places.map((place) => <li key={`${place.runtime.id} ${place.area}`} data-old={place.version}>{t('studio.allRuntimes.behind.old', { place: placeWords(t, place), version: place.version })}</li>)}
            {morePlaces > 0 && <li>{moreWords(t, morePlaces)}</li>}
          </ul>
        </Line>
      ))}
      {rulesBehind && (
        <Line name="content-rules">
          <div className="min-w-0">
            {hasRules ? <ShellLink href={studioContentRulesPath(orgSlug)} className={TO}>{t('studio.allRuntimes.behind.rules')}</ShellLink> : <span className="font-medium">{t('studio.allRuntimes.behind.rules')}</span>}
            <span className={`block ${BESIDE}`} data-newest={rulesBehind.newest}>{t('studio.allRuntimes.behind.rulesNewest', { number: formatNumber(rulesBehind.newest) })}</span>
          </div>
          <ul role="list" className={BESIDE}>
            {rulesBehind.runtimes.map(({ id, name, number }) => <li key={id} data-old={number ?? 'none'}>{number === null ? t('studio.allRuntimes.behind.rulesNone', { runtime: written(name) }) : t('studio.allRuntimes.behind.rulesOld', { runtime: written(name), number: formatNumber(number) })}</li>)}
            {rulesBehind.more > 0 && <li>{moreWords(t, rulesBehind.more)}</li>}
          </ul>
        </Line>
      )}
    </Part>
  )
}
