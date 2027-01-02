/**
 * The first page of the company map (PRV-5): what it is for, and the four steps from nothing to the first answer. Each says what is there already, and has the
 * button to the place where it is done, for whoever may do it there. It stands where the map has no entry yet.
 */
import { Check } from 'lucide-react'
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { memberAllows } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../format'
import { guidePath } from '../guides/guides'
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from '../pages/page-parts'
import { settingsPath } from '../settings/registry'
import { useCurrentOrg, type CurrentOrg } from '../shell/OrgRoute'
import { platform } from '../shell/platform'
import { ShellLink } from '../shell/ShellLink'
import { LINK } from '../studio/ontology/parts'
import { CHIP } from './Chips'
import { firstSteps, type FirstStepId, type StepFacts } from './first-steps'
import { EXAMPLE, EXAMPLE_NAME, mapPath } from './paths'
import { useSources, type KnownSource } from './sources'
import { MAP_TABS } from './tabs'
import { useStepFacts } from './use-step-facts'
import { WalksCard } from './WalksCard'

/** More names are a list, and there is a page for that. */
const NAMES_SHOWN = 3

export interface FirstStepsProps {
  org: Pick<CurrentOrg, 'slug' | 'role' | 'rights'>
  /** Null: they could not be read, or this person may ask none. */
  sources: readonly (Pick<KnownSource, 'name'> & Pick<KnownSource, 'ways'>)[] | null
  /** What the map has. Nobody has to have read it for an empty one. */
  facts?: Partial<Omit<StepFacts, 'sources'>>
  /** What this person may do in the map. */
  may?: { write: boolean; approve: boolean }
  /** The tabs that there are, by their id: a step leads only to a page that is there. */
  tabs?: readonly string[]
}

/** On the page of an organisation, with what its map and its sources say. */
export function FirstSteps() {
  const org = useCurrentOrg()
  const { all } = useSources()
  return <FourSteps org={org} sources={all} facts={useStepFacts(platform, org.orgId, memberAllows(org, 'data.ask'))} may={{ write: memberAllows(org, 'company_map.write'), approve: memberAllows(org, 'company_map.approve') }} />
}

export function FourSteps({ org, sources: listed, facts = {}, may = { write: true, approve: true }, tabs = MAP_TABS.map(({ id }) => id) }: FirstStepsProps) {
  const { t } = useTranslation()
  const id = useId()
  const { entries = 0, waiting = 0, approved = 0, asked = null } = facts
  // one whose connections are all deleted stays in the list, because entries may name it. Nobody can ask it, so it is none to begin with
  const sources = listed?.filter(({ ways }) => ways === undefined || ways.some(({ state }) => state !== 'gone')) ?? null
  // connected, and nobody has said yet what of it may be seen: no draft and no question gets anything out of it
  const unchosen = sources?.filter(({ ways }) => ways !== undefined && ways.every(({ state }) => state === 'choose' || state === 'gone')) ?? []
  const steps = firstSteps({ sources: sources === null ? null : sources.length - unchosen.length, entries, waiting, approved, asked })
  const isTheirs: Readonly<Record<FirstStepId, boolean>> = { sources: memberAllows(org, 'data.manage'), draft: may.write, decide: may.approve, ask: memberAllows(org, 'data.ask') }
  const to = (tab: string, query?: string) => (tabs.includes(tab) ? mapPath(org.slug, tab, query) : null)
  /** The place of a step, and what its button says. Null: that page is not there yet. */
  const place: Readonly<Record<FirstStepId, { href: string; label: string } | null>> = {
    sources: { href: to('sources') ?? settingsPath(org.slug, 'databases'), label: t(unchosen.length > 0 ? 'companyMap.first.sources.choose' : 'companyMap.first.sources.do') },
    draft: (() => { const [drafts, byHand] = [to('drafts'), to('entries', 'page=new')]; return drafts !== null ? { href: isTheirs.ask ? `${drafts}/new` : drafts, label: t('companyMap.first.draft.do') } : byHand !== null ? { href: byHand, label: t('companyMap.first.draft.byHand') } : null })(),
    decide: (() => { const href = to('entries', 'state=open'); return href === null ? null : { href, label: t('companyMap.first.decide.do') } })(),
    ask: (() => { const href = to('ask'); return href === null ? null : { href, label: t('companyMap.first.ask.do') } })(),
  }
  const there: Readonly<Record<FirstStepId, string | null>> = {
    // whoever does not look after them hears of none that is closed to them, so "none is connected" could be wrong
    sources: sources === null ? null : sources.length === 0 ? t(isTheirs.sources ? 'companyMap.first.sources.none' : 'companyMap.first.sources.noneForYou') : t('companyMap.first.sources.there', { count: sources.length, number: formatNumber(sources.length), names: namesOf(sources, t('companyMap.first.sources.more')) }),
    draft: entries ? t('companyMap.first.draft.there', { count: entries, number: formatNumber(entries) }) : null,
    decide: waiting ? t('companyMap.first.decide.there', { count: waiting, number: formatNumber(waiting) }) : null,
    ask: null,
  }
  return (
    <section aria-labelledby={id} className="mx-auto flex max-w-5xl min-w-0 flex-col gap-5 px-4 py-8 sm:px-6" data-map-first="">
      <header className="mx-auto flex max-w-xl flex-col gap-1.5 text-center">
        <h2 id={id} className="text-display font-semibold text-balance">{t('companyMap.first.title')}</h2>
        <p className="text-label text-secondary text-pretty">{t('companyMap.first.text')}</p>
        {/* an empty page for somebody who only reads says nothing of the map of the company: perhaps it is there, and nothing of it is theirs to see */}
        {!may.write && !may.approve && <p className="text-label text-pretty" data-first-nothing="">{t('companyMap.find.nothingForYou')}</p>}
        <p className="text-label-sm"><a href={guidePath('company-map')} target="_blank" rel="noreferrer noopener" className={`${LINK} inline-flex min-h-7 items-center pointer-coarse:min-h-11`} data-first-guide="">{t('companyMap.first.guide')}</a></p>
      </header>
      <ol role="list" className="grid min-w-0 gap-3 sm:grid-cols-2 min-[64rem]:grid-cols-4">
        {steps.map(({ id: step, state }, index) => {
          const at = place[step]
          return (
            <li key={step} className={`flex min-w-0 flex-col gap-1.5 rounded-xl border bg-raised p-4 shadow-lift-1 ${state === 'next' ? 'border-accent' : 'border-border'}`} aria-current={state === 'next' ? 'step' : undefined} data-first-step={step} data-step-state={state}>
              {state === 'done'
                ? <span className={`${CHIP} w-fit gap-1 bg-success-tint text-success`}><Check aria-hidden="true" className="size-3.5" />{t('companyMap.first.done')}</span>
                : <span aria-hidden="true" className="grid size-6 place-items-center rounded-full bg-accent-tint text-label-sm font-semibold text-accent">{formatNumber(index + 1)}</span>}
              <h3 className="mt-1 text-label font-semibold">{t(`companyMap.first.${step}.title`)}</h3>
              <p className="text-label-sm text-secondary">{t(`companyMap.first.${step}.text`)}</p>
              {there[step] !== null && <p className="text-label-sm wrap-anywhere" data-step-there="">{there[step]}</p>}
              {step === 'sources' && unchosen.length > 0 && <p className="text-label-sm wrap-anywhere" data-step-unchosen="">{t('companyMap.first.sources.unchosen', { names: namesOf(unchosen, t('companyMap.first.sources.more')) })}</p>}
              <div className="mt-auto pt-2">
                {!isTheirs[step] ? <p className="text-label-sm text-secondary" data-step-not-you="">{t(`companyMap.first.${step}.notYou`)}</p>
                  : at === null ? <p className="text-label-sm text-secondary" data-step-soon="">{t('companyMap.first.soon')}</p>
                  : <ShellLink href={at.href} className={state === 'next' ? PRIMARY_BUTTON_CLASS : SECONDARY_BUTTON_CLASS} data-step-do="">{at.label}</ShellLink>}
              </div>
            </li>
          )
        })}
      </ol>
      <div className="flex min-w-0 flex-wrap items-center gap-x-6 gap-y-3 rounded-xl border border-border bg-accent-tint p-4" data-first-example="">
        <div className="min-w-0 flex-[1_1_20rem]">
          <h3 className="text-label font-semibold">{t('companyMap.example.try.title')}</h3>
          <p className="text-label-sm text-secondary">{t('companyMap.example.try.text', { company: EXAMPLE_NAME })}</p>
        </div>
        <ShellLink href={mapPath(org.slug, EXAMPLE)} className={SECONDARY_BUTTON_CLASS}>{t('companyMap.example.try.do')}</ShellLink>
      </div>
      <WalksCard />
    </section>
  )
}

function namesOf(sources: readonly Pick<KnownSource, 'name'>[], more: string): string {
  const names = sources.map(({ name }) => name)
  return formatList(names.length > NAMES_SHOWN ? [...names.slice(0, NAMES_SHOWN), more] : names)
}
