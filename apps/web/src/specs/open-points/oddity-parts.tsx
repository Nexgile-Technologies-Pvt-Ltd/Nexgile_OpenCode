/**
 * IMP-7: what looks wrong and somebody relies on (docs/specs/oddities.md), in the list and on the page of its point: who
 * relies on it, the files where the product does it, the test that holds it, and until when it stays.
 */
import { SPECS_LINK_WRAP as LINK } from '../components/specs-styles'
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { isOddityKind, type OpenPoint, type OpenPointCode } from '@nexgile/platform-client'
import { Anchor, CircleHelp } from 'lucide-react'
import { SecondaryButton } from '../../pages/page-parts'
import { useFlag } from '../../shell/flags'
import { ShellLink } from '../components/parts'
import { SpecsSubNav } from '../components/SpecsSubNav'
import { STATUS_KEYS } from '../items/model'
import { odditiesPath, openPointsPath, workItemPath } from '../paths'
import { codeHost, withoutSharedIndent } from '../sources/model'
import { useVersionTimes } from '../versions/parts'
import { today } from './model'
import type { Place } from './parts'
import { placeWords } from './places'

/** Places named in the list; the others are on the point's page. */
const SHORT_PLACES = 2

/** All open points, or what looks wrong; only while `specs.oddities` is on. */
export function PointsNav({ at, current }: { at: Place; current: 'points' | 'oddities' }) {
  const { t } = useTranslation()
  const on = useFlag('specs.oddities', at.orgId)
  if (!on) return null
  const links = [
    { id: 'points', label: t('specs.oddities.nav.points'), href: openPointsPath(at.orgSlug, at.projectKey), icon: CircleHelp },
    { id: 'oddities', label: t('specs.oddities.title'), href: odditiesPath(at.orgSlug, at.projectKey), icon: Anchor },
  ]
  return <SpecsSubNav name="points" label={t('specs.oddities.nav.label')} current={current} links={links} />
}

/** Who relies on what looks wrong. On the page of a point also that nobody said it yet. */
export function ReliedOnBy({ point, short = false }: { point: Pick<OpenPoint, 'kind' | 'reliedOnBy'>; short?: boolean }) {
  const { t } = useTranslation()
  if (!isOddityKind(point.kind) || (short && !point.reliedOnBy)) return null
  if (short) return <p className="line-clamp-3 min-w-0 text-label-sm wrap-anywhere" dir="auto" data-point-relied-on=""><span className="font-medium">{t('specs.oddities.reliedOnBy.label')}</span>: {point.reliedOnBy}</p>
  return (
    <div className="flex min-w-0 flex-col gap-1" data-point-relied-on={point.reliedOnBy ? '' : 'nobody'}>
      <h3 className="text-label font-semibold">{t('specs.oddities.reliedOnBy.label')}</h3>
      {point.reliedOnBy ? <p className="min-w-0 whitespace-pre-wrap wrap-anywhere text-label" dir="auto">{point.reliedOnBy}</p> : <p className="text-label-sm text-foreground/70">{t('specs.oddities.reliedOnBy.nobody')}</p>}
    </div>
  )
}

function CodePlace({ code }: { code: OpenPointCode }) {
  const { t } = useTranslation()
  const words = placeWords(code, t)
  return (
    <li className="flex min-w-0 flex-col gap-1 rounded-lg border border-border p-3 text-label-sm" data-point-code={code.path}>
      <p className="min-w-0 font-mono wrap-anywhere">{words}</p>
      <p className="min-w-0 text-foreground/70 wrap-anywhere">{[code.repository, ...(code.lineFrom === null ? [t('specs.oddities.place.whole')] : []), ...(code.commit ? [t('specs.sources.code.commit', { commit: code.commit.slice(0, 7) })] : [])].join(' · ')}</p>
      {code.text !== null && <pre className="max-h-60 min-w-0 overflow-auto rounded-sm border border-border bg-foreground/5 px-2 py-1 font-mono text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" tabIndex={0} aria-label={t('specs.sources.code.label', { place: words })} dir="ltr" data-point-code-text="">{withoutSharedIndent(code.text)[0]}</pre>}
      {!code.isConnected ? (
        <p className="font-medium" data-point-code-gone="">{t('specs.oddities.place.disconnected')}</p>
      ) : (
        code.commit === null && <p className="text-foreground/70" data-point-code-unread="">{t('specs.oddities.place.unread')}</p>
      )}
      {code.url && (
        <a href={code.url} target="_blank" rel="noopener noreferrer nofollow" className={`${LINK} w-fit`} data-point-code-link="">
          {t('specs.sources.code.openOn', { host: codeHost(code.url) })}
          <span className="sr-only"> {words} {t('specs.sources.newTab')}</span>
        </a>
      )}
    </li>
  )
}

/** Where the product does it: the files with their lines as they were read when somebody named them. */
export function OddityCode({ code, isHidden = false, short = false }: { code: readonly OpenPointCode[]; /** It has places that this reader does not see. */ isHidden?: boolean; short?: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  if (short) {
    if (code.length === 0) return null
    const more = code.length - SHORT_PLACES
    return (
      <p className="min-w-0 text-label-sm text-foreground/70 wrap-anywhere" data-point-places={code.length}>
        <span className="font-mono">{code.slice(0, SHORT_PLACES).map((c) => placeWords(c, t)).join('; ')}</span>
        {more > 0 && ` ${t('specs.openPoints.list.aboutMore', { count: more })}`}
      </p>
    )
  }
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2" data-point-places={code.length}>
      <h3 id={id} className="text-label font-semibold">{t('specs.oddities.place.legend')}</h3>
      {code.length === 0 ? (
        <p className="text-label-sm text-foreground/70" data-point-code-hidden={isHidden || undefined}>{t(isHidden ? 'specs.openPoints.codeForMembers' : 'specs.oddities.place.none')}</p>
      ) : (
        <>
          <p className="text-label-sm text-foreground/70 empty:hidden">{[...(code.some((c) => c.isConnected) ? [t('specs.oddities.place.warns')] : []), ...(code.some((c) => c.text !== null) ? [t('specs.oddities.place.asNamed')] : [])].join(' ')}</p>
          <ul className="flex min-w-0 flex-col gap-3">{code.map((c, i) => <CodePlace key={`${c.repository}:${c.path}:${c.lineFrom}:${i}`} code={c} />)}</ul>
        </>
      )}
    </section>
  )
}

/** Of what stays: the work item that asks for a test which holds it, or the button that makes one. */
export function TestOfPoint({ point, at, busy, onMake }: { point: OpenPoint; at: Place; busy: boolean; onMake: (() => void) | null }) {
  const { t } = useTranslation()
  if (!isOddityKind(point.kind) || point.state !== 'decided' || point.verdict !== 'keep') return null
  const { test } = point
  if (!test && !onMake) return null
  return (
    <div className="flex min-w-0 flex-col gap-2 border-t border-border pt-3 text-label-sm" data-point-test={test?.item ?? ''}>
      {test ? (
        <p className="min-w-0 wrap-anywhere">
          {t('specs.oddities.test.item')} <ShellLink href={workItemPath(at.orgSlug, at.projectKey, test.item)} className={`${LINK} font-mono`} data-point-test-item="">{test.item}</ShellLink> <span className="text-foreground/70">({t(STATUS_KEYS[test.status])})</span>
        </p>
      ) : (
        <>
          <p>{t('specs.oddities.test.none')}</p>
          <SecondaryButton className="w-fit" onClick={onMake!} disabled={busy} data-point-action="hold">{t('specs.oddities.test.make')}</SecondaryButton>
        </>
      )}
    </div>
  )
}

/** The date of what was decided: until when it stays, or by when it is fixed. Null without one. */
export function untilKey(point: Pick<OpenPoint, 'state' | 'verdict' | 'dueOn' | 'fix'>, now: number): string | null {
  if (point.state !== 'decided' || !point.dueOn || (point.verdict !== 'keep' && point.verdict !== 'fix')) return null
  const over = point.dueOn < today(now) && point.fix?.stage !== 'done'
  return point.verdict === 'keep' ? (over ? 'specs.oddities.until.keepOver' : 'specs.oddities.until.keep') : over ? 'specs.oddities.until.fixOver' : 'specs.oddities.until.fix'
}
export function UntilText({ point, now }: { point: Pick<OpenPoint, 'state' | 'verdict' | 'dueOn' | 'fix'>; now: number }) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  const key = untilKey(point, now)
  if (!key) return null
  return <span className={key.endsWith('Over') ? 'font-medium' : undefined} data-point-until={point.dueOn} data-point-until-over={key.endsWith('Over') || undefined}>{t(key, { day: day(point.dueOn!) })}</span>
}
