/** One new part of Studio on its page (RDY-1): what people get, how it was tried, and the button of an Owner or an Admin. */
import { useTranslation } from 'react-i18next'
import { ExternalLink } from 'lucide-react'
import { partGuide, type TriedWith } from '@nexgile/agent-spec/parts'
import { written } from '@nexgile/agent-spec/signs'
import { formatDate, formatDay } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { SettingsSwitch } from '../../settings/components/SettingsSwitch'
import { LINK } from '../changes/parts'
import { askedWords, partsOfRuntime, stateOf, turnedWords, type PartHere } from './part-words'

/** The columns of the table, once the page has the room for them. */
export const COLUMNS = '@4xl:grid @4xl:grid-cols-[11rem_minmax(0,1fr)_8.5rem_9rem] @4xl:gap-x-5'

/** Quiet: there are seventeen of them below each other. */
const MORE = 'inline-flex w-fit cursor-pointer list-none items-center gap-2 rounded-sm text-label-sm font-medium text-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent after:size-1.5 after:shrink-0 after:-translate-y-0.5 after:rotate-45 after:border-r-2 after:border-b-2 after:border-current [details[open]>&]:after:translate-y-0.5 [details[open]>&]:after:rotate-225 [&::-webkit-details-marker]:hidden'

const TRIED: Readonly<Record<TriedWith, { word: string; look: string }>> = {
  account: { word: 'studio.parts.tried.account', look: 'border-success/40 text-[color:var(--success-text)]' },
  program: { word: 'studio.parts.tried.program', look: 'border-border' },
  made_up: { word: 'studio.parts.tried.made_up', look: 'border-[color:var(--info-solid)]' },
}

export interface PartRowProps {
  part: PartHere
  /** Whether the person turns parts on and off, and asks for them. */
  mayTurn: boolean
  onTurn(): void
  onAsk(): void
}

export function PartRow({ part: { name, about, now }, mayTurn, onTurn, onAsk }: PartRowProps) {
  const { t } = useTranslation()
  const state = stateOf(now)
  const inRuntime = partsOfRuntime(about)
  const { word, look } = TRIED[about.tried.with]
  const Label = <span className="text-label-sm text-secondary" data-part-words="">{t(state === 'on' ? 'studio.parts.on' : state === 'closed' ? 'studio.parts.closed' : 'studio.parts.off')}</span>
  return (
    <li className={`flex min-w-0 flex-col gap-2 border-b border-border px-4 py-4 last:border-b-0 ${COLUMNS}`} data-studio-part={name} data-state={state}>
      <h2 className="min-w-0 text-label font-semibold wrap-anywhere">{about.title}</h2>
      <div className="flex min-w-0 flex-col gap-2 wrap-anywhere">
        <p className="text-label">{about.does}</p>
        {now.turned === null ? now.standing === 'on' && <p className="text-label-sm text-secondary" data-part-by-us="">{t(now.fromStart ? 'studio.parts.fromStart' : 'studio.parts.byUs')}</p> : (
          <p dir="auto" className="text-label-sm text-secondary" data-part-turned="">{turnedWords(t, now.turned, formatDate)} “{written(now.turned.reason)}”</p>
        )}
        {state === 'no_place' && <p className="text-label-sm" data-part-no-place="">{t('studio.parts.noPlace')}</p>}
        {state === 'closed' && now.asked !== null && (
          <div className="text-label-sm" data-part-asked="">
            <p dir="auto">{askedWords(t, now.asked, formatDate)}</p>
            <blockquote dir="auto" className="border-s-2 border-border ps-3 whitespace-pre-line">{written(now.asked.for)}</blockquote>
          </div>
        )}
        <details className="min-w-0">
          <summary className={MORE}><span>{t('studio.parts.more')}<span className="sr-only">: {about.title}</span></span></summary>
          <dl className="mt-2 grid min-w-0 gap-x-3 gap-y-1.5 text-label-sm sm:grid-cols-[max-content_minmax(0,1fr)] [&>dt]:font-medium [&>dd]:min-w-0">
            {about.needs && <><dt>{t('studio.parts.needs')}</dt><dd>{about.needs}</dd></>}
            {about.leaves && <><dt>{t('studio.parts.leaves')}</dt><dd>{about.leaves}</dd></>}
            <dt>{t('studio.parts.triedWord', { date: formatDay(about.tried.on) })}</dt><dd>{about.tried.how}</dd>
          </dl>
          {inRuntime && <p className="mt-2 text-label-sm">{t('studio.parts.inRuntime', { parts: inRuntime })}</p>}
          <a href={partGuide(about.guide)} target="_blank" rel="noreferrer noopener" aria-label={t('studio.parts.guideOf', { name: about.title })} className={`${LINK} mt-2 inline-flex items-center gap-1 underline underline-offset-2`}>
            {t('studio.parts.guide')}<ExternalLink aria-hidden="true" className="size-3.5" />
          </a>
        </details>
      </div>
      <p className="min-w-0"><span className={`inline-flex rounded border px-1.5 text-label-sm font-medium ${look}`} data-part-tried={about.tried.with}>{t(word)}</span></p>
      <div className="flex min-w-0 flex-wrap items-center gap-2 @4xl:flex-col @4xl:items-start">
        {!mayTurn || state === 'no_place' ? Label : state === 'closed' ? (
          <>
            {Label}
            <SecondaryButton className="min-h-9" onClick={onAsk} data-part-ask="">{t(now.asked === null ? 'studio.parts.askFor.button' : 'studio.parts.askAgain')}<span className="sr-only">: {about.title}</span></SecondaryButton>
          </>
        ) : (
          <span className="inline-flex min-h-9 items-center gap-2">
            <SettingsSwitch checked={state === 'on'} onChange={onTurn} aria-label={t('studio.parts.switch', { name: about.title })} data-part-switch="" />
            <span aria-hidden="true">{Label}</span>
          </span>
        )}
      </div>
    </li>
  )
}
