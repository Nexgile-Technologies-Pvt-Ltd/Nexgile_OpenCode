/** What a release still needs (STU-8): each thing with what to do about it, and the way to where it is done. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, KeyRound, Minus, Server, Users } from 'lucide-react'
import type { StudioReleaseNeed, StudioTestPlace } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatDay, formatList, formatNumber } from '../../format'
import { ShellLink } from '../../shell/ShellLink'
import { FindingLine } from '../canvas/Findings'
import { InCode } from '../canvas/in-code'
import { LINK } from '../changes/parts'
import { studioAgentsPath, studioProjectPath, studioRuntimesPath } from '../paths'
import { queryOf } from '../tests/place'
import { SUMMARY } from './parts'
import { elsewhereWords } from './words'
import './release.css'

const TITLES: Readonly<Record<StudioReleaseNeed['code'], string>> = {
  branch: 'studio.branches.release.title',
  check: 'studio.releases.need.check.title', map: 'studio.releases.need.map.title', known_answers: 'studio.releases.need.known.title', tests: 'studio.releases.need.tests.title', severity: 'studio.releases.need.severity.title',
  number: 'studio.releases.need.number.title', owners: 'studio.releases.need.owners.title', connections: 'studio.releases.need.connections.title',
  second_person: 'studio.releases.need.person.title', key: 'studio.releases.need.key.title',
}
const NUMBERS = { none: 'studio.releases.need.number.ok', taken: 'studio.releases.need.number.taken', draft: 'studio.releases.need.number.draft', missing: 'studio.releases.need.number.missing' } as const

/** So many agents without somebody who answers for them are named. */
const NAMED = 5
/** So many numbers that are wrong. The others stand in the list to which the link leads. */
const WRONG = 10

export interface NeedsProps {
  needs: readonly StudioReleaseNeed[]
  named: { name: string; version: string } | null
  orgSlug: string
  projectId: string
  isPersonal: boolean
  /** Only some people see the project: an Admin who is not among them can't approve it (ORG-1). */
  isOfSome?: boolean | undefined
  keyHref: string
  /** The page of a release. Left out: nothing leads to another one from here. */
  releaseHref?: ((id: string) => string) | undefined
  /** Below the check. The page of a request has a part of its own for them. */
  warnings?: ReactNode
  /** The areas in which a release can work for real. Left out: it is not a question here, as for a release that is only for tests. */
  places?: readonly StudioTestPlace[] | undefined
  /** Whether a Runtime is connected all the same, with areas for tests only. */
  isOnlyForTests?: boolean
  /** Nexgile runs a Runtime for a first try (HST-1): without a place of one's own a signed release still finds one. */
  offersTrial?: boolean
}

/** Where something is done, and what stands there besides the sentence. */
function More({ need, orgSlug, projectId, keyHref, releaseHref }: { need: StudioReleaseNeed } & Pick<NeedsProps, 'orgSlug' | 'projectId' | 'keyHref' | 'releaseHref'>): ReactNode {
  const { t } = useTranslation()
  const link = (href: string, words: string, name: string) => <ShellLink href={href} className={`${LINK} mt-auto w-fit pt-1`} data-need-link={name}>{words}</ShellLink>
  switch (need.code) {
    case 'branch':
      return link(studioProjectPath(orgSlug, projectId, 'git'), t('studio.branches.release.link'), 'branch')
    case 'check':
      return (
        <>
          <ul role="list" className="flex min-w-0 flex-col gap-2" data-need-findings={need.errors}>{need.findings.map((finding, index) => <li key={index} className="min-w-0"><FindingLine finding={finding} /></li>)}</ul>
          {need.errors > need.findings.length && <p>{t('studio.releases.need.check.first', { shown: formatNumber(need.findings.length), all: formatNumber(need.errors) })}</p>}
          {link(studioProjectPath(orgSlug, projectId, 'code'), t('studio.releases.need.check.link'), 'code')}
        </>
      )
    case 'map':
      return link(studioProjectPath(orgSlug, projectId, 'map'), t('studio.releases.need.map.link'), 'map')
    case 'known_answers':
      return (
        <>
          <ul role="list" className="flex min-w-0 flex-col gap-1.5" data-need-wrong={need.left}>
            {need.wrong.slice(0, WRONG).map(({ id, title, note }) => <li key={id} dir="auto" className="min-w-0 wrap-anywhere"><ShellLink href={studioProjectPath(orgSlug, projectId, 'map', { view: 'questions', entry: `number/${id}` })} className={LINK}>{written(title)}</ShellLink> <span className="text-secondary">{written(note)}</span></li>)}
          </ul>
          {link(studioProjectPath(orgSlug, projectId, 'map', { view: 'questions' }), t('studio.releases.need.known.link'), 'known_answers')}
        </>
      )
    case 'tests':
      // the report below names each case and rule, so its long sentence is not said twice
      return need.reasons.length > 0 && <ul role="list" className="flex min-w-0 flex-col gap-1" data-need-reasons="">{need.reasons.map(({ code, message }, index) => <li key={index} dir="auto" className="min-w-0 wrap-anywhere">{code === 'failed' ? t('studio.releases.need.tests.failed') : message}</li>)}</ul>
    case 'severity':
      return link(studioProjectPath(orgSlug, projectId, 'tests', queryOf({ page: 'judges', isSeverity: true })), t('studio.releases.need.severity.link'), 'severity')
    case 'number':
      return (
        <>
          {need.again !== undefined && releaseHref && link(releaseHref(need.again), t('studio.releases.need.number.againLink'), 'again')}
          {link(studioProjectPath(orgSlug, projectId, 'code', { file: 'agent-package.yaml' }), t('studio.releases.need.number.link'), 'number')}
        </>
      )
    case 'owners':
      return link(studioAgentsPath(orgSlug, { project: projectId, owner: 'nobody' }), t('studio.releases.need.owners.link'), 'owners')
    case 'connections':
      return link(studioProjectPath(orgSlug, projectId, 'code', { file: 'connections.yaml' }), t('studio.releases.need.connections.link'), 'connections')
    case 'second_person':
      return null
    case 'key':
      return link(keyHref, t('studio.releases.need.key.link'), 'key')
  }
}

/** What the check warns about: it stops no release, and whoever approves has to know it. Nothing when there is nothing. */
export function Warnings({ needs, orgSlug, projectId, isOpen = false }: Pick<NeedsProps, 'needs' | 'orgSlug' | 'projectId'> & { isOpen?: boolean }) {
  const { t } = useTranslation()
  const check = needs.find((need) => need.code === 'check')
  if (!check || check.warnings === 0) return null
  const { warnings, warned } = check
  return (
    <details open={isOpen || undefined} className="min-w-0" data-release-warnings={warnings}>
      <summary className={SUMMARY}>{t('studio.releases.warnings.count', { count: warnings, number: formatNumber(warnings) })}</summary>
      <div className="mt-2 flex min-w-0 flex-col gap-2">
        <p>{t('studio.releases.warnings.about')}</p>
        <InCode hrefOf={(file, line) => studioProjectPath(orgSlug, projectId, 'code', { file, line: line === undefined ? null : String(line) })}>
          <ul role="list" className="flex min-w-0 flex-col gap-2">{warned.map((finding, index) => <li key={index} className="min-w-0"><FindingLine finding={finding} leadsToCode /></li>)}</ul>
        </InCode>
        {warnings > warned.length && <p data-more-warnings="">{t('studio.releases.warnings.first', { shown: formatNumber(warned.length), all: formatNumber(warnings) })}</p>}
      </div>
    </details>
  )
}

export function Needs({ needs, named, orgSlug, projectId, isPersonal, isOfSome = false, keyHref, releaseHref, warnings, places, isOnlyForTests = false, offersTrial = false }: NeedsProps) {
  const { t } = useTranslation()
  const elsewhere = elsewhereWords(t, needs, named?.name ?? '')
  const sentence = (need: StudioReleaseNeed): string => {
    switch (need.code) {
      case 'branch': return t(need.ok ? 'studio.branches.release.ok' : 'studio.branches.release.no', { branch: need.branch })
      case 'check': return need.ok ? t('studio.releases.need.check.ok') : t('studio.releases.need.check.missing', { count: need.errors, number: formatNumber(need.errors) })
      case 'map':
        return need.ok
          ? need.total === 0 ? t('studio.releases.need.map.none') : t('studio.releases.need.map.ok', { count: need.total, number: formatNumber(need.total) })
          : need.total === 1 ? t('studio.releases.need.map.missingOnly')
          : t('studio.releases.need.map.missing', { count: need.left, number: formatNumber(need.left), all: formatNumber(need.total) })
      case 'known_answers':
        return !need.ok
          ? t('studio.releases.need.known.wrong', { count: need.left, number: formatNumber(need.left), all: formatNumber(need.total) })
          : need.unchecked === need.total || need.at === null ? t('studio.releases.need.known.never', { count: need.total, number: formatNumber(need.total) })
          : `${t('studio.releases.need.known.ok', { count: need.total - need.unchecked, number: formatNumber(need.total - need.unchecked), day: formatDay(need.at) })}${need.unchecked === 0 ? '' : ` ${t('studio.releases.need.known.some', { count: need.unchecked, number: formatNumber(need.unchecked) })}`}`
      case 'tests': return need.ok ? t('studio.releases.need.tests.ok') : need.reasons.length === 0 ? t('studio.releases.need.tests.missing') : t('studio.releases.need.tests.not')
      case 'severity':
        return need.ok
          ? t('studio.releases.need.severity.ok', { count: need.total, number: formatNumber(need.total) })
          : t('studio.releases.need.severity.looser', { count: need.looser.length, names: formatList(need.looser.slice(0, NAMED)) })
      case 'number': {
        const { name = '', version = '' } = named ?? {}
        if (need.again !== undefined) return t('studio.releases.need.number.again', { version })
        if (need.same) return t('studio.releases.need.number.same', { version })
        return `${t(NUMBERS[need.problem], { name, version, without: version.replace(/[-+].*$/, '') })}${need.lowerThan === null ? '' : ` ${t('studio.releases.need.number.lower', { version: need.lowerThan })}`}`
      }
      case 'owners':
        return need.ok
          ? need.total === 0 ? t('studio.releases.need.owners.none') : t('studio.releases.need.owners.ok', { count: need.total, number: formatNumber(need.total) })
          : t('studio.releases.need.owners.missing', { count: need.left, number: formatNumber(need.left), all: formatNumber(need.total), names: formatList(need.waiting.slice(0, NAMED)) })
      case 'connections':
        return need.ok
          ? t('studio.releases.need.connections.ok', { count: need.total, number: formatNumber(need.total) })
          : t('studio.releases.need.connections.missing', { count: need.refused.length, names: formatList(need.refused.slice(0, NAMED)) })
      case 'second_person':
        // approved already, and it stays so when whoever could have done it has left
        if (need.ok && need.people === 0) return t('studio.releases.need.person.done')
        if (need.lowered !== undefined && need.lowered.length > 0 && !isPersonal) {
          const names = formatList(need.lowered.slice(0, NAMED))
          return need.ok ? t('studio.releases.need.person.lowered', { count: need.people, number: formatNumber(need.people), names }) : t('studio.releases.need.person.missingLowered', { names })
        }
        if (need.of !== undefined && !isPersonal) {
          const unit = need.of ?? t('studio.releases.need.person.thisUnit')
          return need.ok ? t('studio.releases.need.person.ofUnit', { count: need.people, number: formatNumber(need.people), unit }) : t('studio.releases.need.person.missingOfUnit', { unit })
        }
        return need.ok ? t('studio.releases.need.person.ok', { count: need.people, number: formatNumber(need.people) }) : t(isPersonal ? 'studio.releases.need.person.alone' : isOfSome ? 'studio.releases.need.person.missingOfSome' : 'studio.releases.need.person.missing')
      case 'key': return t(need.ok ? 'studio.releases.need.key.ok' : 'studio.releases.need.key.missing')
    }
  }
  return (
    <ul role="list" className="release-needs" data-release-needs={needs.filter(({ ok }) => !ok).length}>
      {needs.map((need) => {
        // somebody can say yes, and nobody has: that is the next step, and not a gap
        const isNext = need.code === 'second_person' && need.ok && need.people > 0
        const Icon = isNext ? Users : need.ok ? Check : need.code === 'key' ? KeyRound : Minus
        return (
          <li key={need.code} data-need={need.code} data-ok={need.ok} data-look={isNext || (!need.ok && need.code === 'key') ? 'next' : need.ok ? 'there' : 'missing'}>
            <span aria-hidden="true"><Icon className="size-4.5" strokeWidth={need.ok && !isNext ? 2.5 : 1.75} /></span>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <p className="font-semibold wrap-anywhere"><span className="sr-only">{t(isNext ? 'studio.releases.need.isNext' : need.ok ? 'studio.releases.need.isThere' : 'studio.releases.need.isMissing')} </span>{t(TITLES[need.code])}</p>
              <p dir="auto" className={`text-label-sm wrap-anywhere ${need.ok ? 'text-secondary' : ''}`}>{sentence(need)}</p>
              {need.code === 'number' && elsewhere !== null && <p dir="auto" className="wrap-anywhere" data-elsewhere="">{elsewhere}</p>}
              {!need.ok && <More need={need} orgSlug={orgSlug} projectId={projectId} keyHref={keyHref} releaseHref={releaseHref} />}
              {need.code === 'check' && warnings}
            </div>
          </li>
        )
      })}
      {places && (
        <li data-release-places={places.length} data-look={places.length > 0 ? 'there' : 'next'}>
          <span aria-hidden="true">{places.length > 0 ? <Check className="size-4.5" strokeWidth={2.5} /> : <Server className="size-4.5" strokeWidth={1.75} />}</span>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <p className="font-semibold wrap-anywhere"><span className="sr-only">{t(places.length > 0 ? 'studio.releases.need.isThere' : 'studio.releases.need.isNext')} </span>{t('studio.releases.need.place.title')}</p>
            <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{places.length === 0 ? t(isOnlyForTests ? 'studio.releases.need.place.onlyTests' : 'studio.releases.need.place.none') : formatList(places.slice(0, 3).map(({ name, area }) => t('studio.releases.need.place.one', { area, runtime: name })))}</p>
            {places.length === 0 && offersTrial && <p className="text-label-sm text-secondary wrap-anywhere" data-place-trial="">{t('studio.releases.need.place.trial')}</p>}
            {places.length === 0 && <ShellLink href={studioRuntimesPath(orgSlug)} className={`${LINK} mt-auto w-fit pt-1`}>{t('studio.releases.need.place.link')}</ShellLink>}
          </div>
        </li>
      )}
    </ul>
  )
}
