/**
 * LRN-2: the **Use** tab of a skill's page (docs/specs/skills.md#how-often-a-skill-is-used): the last twelve months as bars,
 * where the skill was used, how people rated the comments that were made with it and what they wrote, whose skill it is, and the way to its
 * versions.
 *
 * The line above the bars says one month in words: the one under the pointer, else this one. The table under them says all twelve, for the
 * keyboard, for a screen reader and for whoever wants to compare exact numbers. People are a number and never a name.
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, ThumbsDown, ThumbsUp } from 'lucide-react'
import type { SkillSummary, SkillUseMonth, SkillUses } from '@nexgile/platform-client'
import { formatDate, formatMonth, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { platform } from '../../shell/platform'
import { useShellPath } from '../../shell/router'
import { documentPath } from '../agent/chat/answer-changes'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_LINK } from '../components/specs-styles'
import { showSpecSidePanel, type SpecDocumentContext } from '../editor/registries'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { automationPath, librarySkillPath, projectOfPath, skillsPath, threadHref } from '../paths'
import { specsProblem } from '../specs-errors'
import { MONTH_WAYS, monthUses, skillsQuery, usesByWay } from './skill-list'
import { isLibraryCopy } from './skills-model'

/** The way as the head of a column, with its number in a sentence, and in the list of where the skill was used. */
const WAYS: Record<(typeof MONTH_WAYS)[number], { short: string; counted: string; long: string }> = {
  chat: { short: 'specs.skills.use.way.chat', counted: 'specs.skills.use.way.chatCount', long: 'specs.skills.use.way.chatLong' },
  automation: { short: 'specs.skills.use.way.automation', counted: 'specs.skills.use.way.automationCount', long: 'specs.skills.use.way.automationLong' },
  job: { short: 'specs.skills.use.way.job', counted: 'specs.skills.use.way.jobCount', long: 'specs.skills.use.way.jobLong' },
  test: { short: 'specs.skills.use.way.test', counted: 'specs.skills.use.way.testCount', long: 'specs.skills.use.way.testLong' },
}
const SMALL = 'min-h-8 px-3 py-1 text-label-sm pointer-coarse:min-h-11'

export type SkillUseState = { status: 'loading' } | { status: 'ready'; uses: SkillUses } | { status: 'error'; error: unknown }

export function SkillUsePanel({ ctx, client = platform }: { ctx: Pick<SpecDocumentContext, 'orgId' | 'projectId' | 'documentId'>; client?: SpecsClient }) {
  const { orgId, projectId, documentId } = ctx
  const [state, setState] = useState<SkillUseState>({ status: 'loading' })
  const newest = useRef(0)
  const read = useCallback(() => {
    const mine = ++newest.current
    setState({ status: 'loading' })
    client.call('specs.skills.usesOf', { params: { orgId, projectId, documentId } }).then(
      (uses) => {
        if (mine === newest.current) setState({ status: 'ready', uses })
      },
      (error: unknown) => {
        if (mine === newest.current) setState({ status: 'error', error })
      },
    )
  }, [client, orgId, projectId, documentId])
  useEffect(() => {
    const turn = newest
    read()
    return () => void turn.current++
  }, [read])
  // Whose skill it is: without the answer the tab says nothing about it
  const [skill, setSkill] = useState<SkillSummary | null>(null)
  useEffect(() => {
    let isLive = true
    setSkill(null)
    client.call('specs.skills.list', { params: { orgId, projectId } }).then((list) => isLive && setSkill(list.items.find((s) => s.id === documentId) ?? null), () => undefined)
    return () => {
      isLive = false
    }
  }, [client, orgId, projectId, documentId])
  const project = projectOfPath(useShellPath())
  return <SkillUse state={state} skill={skill} place={project && { orgSlug: project.orgSlug, projectKey: project.key }} onRetry={read} />
}

type Place = { orgSlug: string; projectKey: string } | null

export function SkillUse({ state, skill, place, onRetry }: { state: SkillUseState; skill: SkillSummary | null; place: Place; onRetry(): void }) {
  const { t } = useTranslation()
  if (state.status === 'loading') return <div className="p-3"><SkeletonRows rows={6} label={t('specs.skills.use.loading')} /></div>
  if (state.status === 'error') return <div className="p-3"><SpecsProblemNotice problem={specsProblem(state.error)} onRetry={onRetry} /></div>
  const { months, automations, ratings } = state.uses
  return (
    <div className="flex min-w-0 flex-col gap-5 p-3 text-label-sm" data-skill-use={months.map(monthUses).join(',')}>
      <Months months={months} />
      <Where months={months} automations={automations} place={place} />
      <Ratings ratings={ratings} place={place} />
      <Versions skill={skill} place={place} />
    </div>
  )
}

function Months({ months }: { months: readonly SkillUseMonth[] }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const [pointed, setPointed] = useState<number | null>(null)
  const n = (value: number) => formatNumber(value, { locale })
  const most = Math.max(...months.map(monthUses))
  const at = months[pointed ?? months.length - 1]!
  const parts = MONTH_WAYS.filter((way) => at[way] > 0)
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2">
      <h3 id={id} className="font-semibold">{t('specs.skills.use.months')}</h3>
      {most === 0 ? (
        <p data-skill-use-none="">{t('specs.skills.use.none')}</p>
      ) : (
        <>
          {/* Three lines, whatever the month has to say: the bars stay where they are */}
          <div className="min-h-[3lh]" data-skill-use-at={at.month}>
            <p>
              <span className="text-secondary">{formatMonth(at.month, { locale })}</span>{' '}
              <strong className="font-semibold">{t('specs.skills.use.times', { count: monthUses(at), shown: n(monthUses(at)) })}</strong>
              {at.people > 0 && <> {t('specs.skills.use.people', { count: at.people, shown: n(at.people) })}</>}
            </p>
            {parts.length > 1 && <p className="text-secondary">{parts.map((way) => t(WAYS[way].counted, { count: at[way], shown: n(at[way]) })).join(' · ')}</p>}
          </div>
          {/* What a finger chose stays when it is lifted */}
          <div aria-hidden="true" className="flex h-28 min-w-0 items-stretch border-b border-foreground/30" onPointerLeave={(event) => event.pointerType !== 'touch' && setPointed(null)} data-skill-bars="">
            {months.map((month, i) => {
              const uses = monthUses(month)
              return (
                <div key={month.month} className={`flex min-w-0 flex-1 flex-col items-center justify-end rounded-t-md ${pointed === i ? 'bg-fill-hover' : ''}`} onPointerEnter={() => setPointed(i)} onPointerDown={() => setPointed(i)} data-skill-bar={uses}>
                  {uses > 0 && <div className="w-[70%] max-w-6 rounded-t-[4px] bg-accent" style={{ height: `max(3px, ${(uses / most) * 100}%)` }} />}
                </div>
              )
            })}
          </div>
          <div aria-hidden="true" className="flex min-w-0 text-secondary">
            {months.map((month, i) => (
              <span key={month.month} className="flex min-w-0 flex-1 justify-center overflow-visible whitespace-nowrap">{i % 3 === 2 && formatMonth(month.month, { locale, isShort: true })}</span>
            ))}
          </div>
          <Details summary={t('specs.skills.use.table')} data="skill-use-table">
            <div className="max-w-full overflow-x-auto rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-accent" tabIndex={0} role="region" aria-label={t('specs.skills.use.tableOf')}>
              <table className="w-full whitespace-nowrap text-start">
                <thead>
                  <tr className="border-b border-border text-secondary">
                    <th scope="col" className="py-1 pe-3 text-start font-medium">{t('specs.skills.use.month')}</th>
                    {MONTH_WAYS.map((way) => <th key={way} scope="col" className="py-1 pe-3 text-end font-medium">{t(WAYS[way].short)}</th>)}
                    <th scope="col" className="py-1 text-end font-medium">{t('specs.skills.use.peopleColumn')}</th>
                  </tr>
                </thead>
                <tbody>
                  {[...months].reverse().map((month) => (
                    <tr key={month.month} className="border-b border-border/60" data-skill-use-month={month.month}>
                      <th scope="row" className="py-1 pe-3 text-start font-normal">{formatMonth(month.month, { locale })}</th>
                      {MONTH_WAYS.map((way) => <td key={way} className="py-1 pe-3 text-end tabular-nums">{n(month[way])}</td>)}
                      <td className="py-1 text-end tabular-nums">{n(month.people)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Details>
        </>
      )}
    </section>
  )
}

function Where({ months, automations, place }: { months: readonly SkillUseMonth[]; automations: SkillUses['automations']; place: Place }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const byWay = usesByWay(months).filter(({ uses }) => uses > 0)
  if (byWay.length === 0) return null
  const number = (uses: number) => <span className="shrink-0 tabular-nums">{formatNumber(uses, { locale })}</span>
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2">
      <h3 id={id} className="font-semibold">{t('specs.skills.use.where')}</h3>
      <ul aria-labelledby={id} className="flex min-w-0 flex-col gap-1.5">
        {byWay.map(({ way, uses }) => (
          <li key={way} className="min-w-0" data-skill-use-way={way}>
            <div className="flex min-w-0 justify-between gap-3"><span className="min-w-0">{t(WAYS[way].long)}</span>{number(uses)}</div>
            {way === 'automation' && automations.length > 0 && (
              <ul className="flex min-w-0 flex-col gap-1.5 ps-4 pt-1 text-secondary">
                {automations.map((automation) => (
                  <li key={automation.id} className="flex min-w-0 justify-between gap-3" data-skill-use-automation={automation.id}>
                    {place ? <ShellLink href={automationPath(place.orgSlug, place.projectKey, automation.id)} className={`min-w-0 break-words ${SPECS_LINK}`}>{automation.name}</ShellLink> : <span className="min-w-0 break-words">{automation.name}</span>}
                    {number(automation.uses)}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

function Ratings({ ratings, place }: { ratings: SkillUses['ratings']; place: Place }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const { up, down, reasons } = ratings
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2" data-skill-use-ratings={`${up}/${down}`}>
      <h3 id={id} className="font-semibold">{t('specs.skills.use.ratings')}</h3>
      {up + down === 0 ? (
        <p>{t('specs.skills.use.notRated')}</p>
      ) : (
        <p className="flex flex-wrap gap-x-4 gap-y-1">
          <span className="inline-flex items-center gap-1.5"><ThumbsUp aria-hidden="true" className="size-3.5 shrink-0" />{t('specs.skills.use.up', { shown: formatNumber(up, { locale }) })}</span>
          <span className="inline-flex items-center gap-1.5"><ThumbsDown aria-hidden="true" className="size-3.5 shrink-0" />{t('specs.skills.use.down', { shown: formatNumber(down, { locale }) })}</span>
        </p>
      )}
      {reasons.length > 0 && (
        <>
          <h4 id={`${id}-why`} className="font-medium">{t('specs.skills.use.reasons')}</h4>
          <ul aria-labelledby={`${id}-why`} className="flex min-w-0 flex-col gap-2">
            {reasons.map((reason) => {
              const path = place && documentPath(reason.document, place)
              const Thumb = reason.rating === 'up' ? ThumbsUp : ThumbsDown
              return (
                <li key={reason.threadId} className="flex min-w-0 gap-2" data-skill-reason={reason.rating}>
                  <span className="flex h-[1lh] shrink-0 items-center"><Thumb role="img" aria-label={t(reason.rating === 'up' ? 'specs.skills.use.good' : 'specs.skills.use.notGood')} className="size-3.5" /></span>
                  <div className="min-w-0">
                    <p className="[overflow-wrap:anywhere]">{reason.text}</p>
                    <p className="text-secondary [overflow-wrap:anywhere]">
                      {path ? <ShellLink href={threadHref(path, reason.threadId)} className={SPECS_LINK}>{reason.document.title}</ShellLink> : reason.document.title}
                      {' · '}
                      {formatDate(reason.at, { locale })}
                    </p>
                  </div>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </section>
  )
}

/** Whose skill it is and in which version, whether a newer one is there, and the way to the versions of this project. */
function Versions({ skill, place }: { skill: SkillSummary | null; place: Place }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col items-start gap-2">
      <h3 id={id} className="font-semibold">{t('specs.skills.use.versions')}</h3>
      {skill && (
        <p className="[overflow-wrap:anywhere]" data-skill-source={skill.source ?? ''}>
          {skill.source === null ? t('specs.skills.use.own') : t(isLibraryCopy(skill) ? 'specs.skills.use.fromLibrary' : 'specs.skills.use.fromNexgile', { version: skill.sourceVersion ?? 1 })}
          {skill.library && place && <> <ShellLink href={librarySkillPath(place.orgSlug, skill.library.skillId)} className={SPECS_LINK}>{t('specs.skills.page.libraryLink', { name: skill.library.name })}</ShellLink></>}
          {skill.changedHere && <> {t('specs.skills.use.changed')}</>}
        </p>
      )}
      {skill?.newerVersion != null && (
        <p data-skill-newer={skill.newerVersion}>
          {t(isLibraryCopy(skill) ? 'specs.skills.page.newerLibraryVersion' : 'specs.skills.page.newerVersion', { version: skill.newerVersion })}
          {place && <> <ShellLink href={`${skillsPath(place.orgSlug, place.projectKey)}?${skillsQuery({ words: '', order: 'area', only: ['update'] })}`} className={SPECS_LINK}>{t('specs.skills.use.update')}</ShellLink></>}
        </p>
      )}
      {skill?.protected && <p>{t('specs.skills.page.protectedHint')}</p>}
      <p>{t('specs.skills.use.versionsAbout')}</p>
      <SecondaryButton className={SMALL} onClick={() => showSpecSidePanel('history')} data-skill-versions="">{t('specs.skills.use.openHistory')}</SecondaryButton>
    </section>
  )
}

function Details({ summary, data, children }: { summary: string; data: string; children: ReactNode }) {
  return (
    <details className="group min-w-0" {...{ [`data-${data}`]: '' }}>
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-foreground/70 group-open:rotate-90 rtl:rotate-180" />
        {summary}
      </summary>
      <div className="pt-2">{children}</div>
    </details>
  )
}
