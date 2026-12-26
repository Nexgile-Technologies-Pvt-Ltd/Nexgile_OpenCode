/** What a release still needs (STU-8): each thing with what to do about it, and the way to where it is done. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleCheck, CircleDashed, KeyRound } from 'lucide-react'
import type { StudioReleaseNeed } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { ShellLink } from '../../shell/ShellLink'
import { FindingLine } from '../canvas/Findings'
import { InCode } from '../canvas/in-code'
import { LINK } from '../changes/parts'
import { studioProjectPath } from '../paths'
import { SUMMARY } from './parts'
import { elsewhereWords } from './words'

const TITLES: Readonly<Record<StudioReleaseNeed['code'], string>> = {
  check: 'studio.releases.need.check.title', map: 'studio.releases.need.map.title', tests: 'studio.releases.need.tests.title',
  number: 'studio.releases.need.number.title', second_person: 'studio.releases.need.person.title', key: 'studio.releases.need.key.title',
}
const NUMBERS = { none: 'studio.releases.need.number.ok', taken: 'studio.releases.need.number.taken', draft: 'studio.releases.need.number.draft', missing: 'studio.releases.need.number.missing' } as const

export interface NeedsProps {
  needs: readonly StudioReleaseNeed[]
  named: { name: string; version: string } | null
  orgSlug: string
  projectId: string
  isPersonal: boolean
  keyHref: string
  /** Below the check. The page of a request has a part of its own for them. */
  warnings?: ReactNode
}

/** Where something is done, and what stands there besides the sentence. */
function More({ need, orgSlug, projectId, keyHref }: { need: StudioReleaseNeed } & Pick<NeedsProps, 'orgSlug' | 'projectId' | 'keyHref'>): ReactNode {
  const { t } = useTranslation()
  const link = (href: string, words: string, name: string) => <ShellLink href={href} className={`${LINK} mt-auto w-fit pt-1`} data-need-link={name}>{words}</ShellLink>
  switch (need.code) {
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
    case 'tests':
      return need.reasons.length > 0 && <ul role="list" className="flex min-w-0 flex-col gap-1" data-need-reasons="">{need.reasons.map(({ message }, index) => <li key={index} dir="auto" className="min-w-0 wrap-anywhere">{message}</li>)}</ul>
    case 'number':
      return link(studioProjectPath(orgSlug, projectId, 'code', { file: 'agent-package.yaml' }), t('studio.releases.need.number.link'), 'number')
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

export function Needs({ needs, named, orgSlug, projectId, isPersonal, keyHref, warnings }: NeedsProps) {
  const { t } = useTranslation()
  const elsewhere = elsewhereWords(t, needs, named?.name ?? '')
  const sentence = (need: StudioReleaseNeed): string => {
    switch (need.code) {
      case 'check': return need.ok ? t('studio.releases.need.check.ok') : t('studio.releases.need.check.missing', { count: need.errors, number: formatNumber(need.errors) })
      case 'map':
        return need.ok
          ? need.total === 0 ? t('studio.releases.need.map.none') : t('studio.releases.need.map.ok', { count: need.total, number: formatNumber(need.total) })
          : t('studio.releases.need.map.missing', { count: need.left, number: formatNumber(need.left), all: formatNumber(need.total) })
      case 'tests': return need.ok ? t('studio.releases.need.tests.ok') : need.reasons.length === 0 ? t('studio.releases.need.tests.missing') : t('studio.releases.need.tests.not')
      case 'number': {
        const { name = '', version = '' } = named ?? {}
        return `${t(NUMBERS[need.problem], { name, version, without: version.replace(/[-+].*$/, '') })}${need.lowerThan === null ? '' : ` ${t('studio.releases.need.number.lower', { version: need.lowerThan })}`}`
      }
      case 'second_person':
        // approved already, and it stays so when whoever could have done it has left
        return need.ok && need.people === 0 ? t('studio.releases.need.person.done') : need.ok ? t('studio.releases.need.person.ok', { count: need.people, number: formatNumber(need.people) }) : t(isPersonal ? 'studio.releases.need.person.alone' : 'studio.releases.need.person.missing')
      case 'key': return t(need.ok ? 'studio.releases.need.key.ok' : 'studio.releases.need.key.missing')
    }
  }
  return (
    <ul role="list" className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3" data-release-needs={needs.filter(({ ok }) => !ok).length}>
      {needs.map((need) => (
        <li key={need.code} className="flex min-w-0 gap-2.5 rounded-lg border border-border bg-sunken p-3.5" data-need={need.code} data-ok={need.ok}>
          {need.ok ? <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-[color:var(--success-text)]" /> : need.code === 'key' ? <KeyRound aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-secondary" /> : <CircleDashed aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />}
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <p className="font-semibold wrap-anywhere"><span className="sr-only">{t(need.ok ? 'studio.releases.need.isThere' : 'studio.releases.need.isMissing')} </span>{t(TITLES[need.code])}</p>
            <p dir="auto" className={`text-label-sm wrap-anywhere ${need.ok ? 'text-secondary' : ''}`}>{sentence(need)}</p>
            {need.code === 'number' && elsewhere !== null && <p dir="auto" className="wrap-anywhere" data-elsewhere="">{elsewhere}</p>}
            {!need.ok && <More need={need} orgSlug={orgSlug} projectId={projectId} keyHref={keyHref} />}
            {need.code === 'check' && warnings}
          </div>
        </li>
      ))}
    </ul>
  )
}
