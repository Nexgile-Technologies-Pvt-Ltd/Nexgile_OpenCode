/** One connected Runtime: how it is, what runs in its areas, and what Owners and Admins can do with it (STU-12). */
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, ExternalLink, Server } from 'lucide-react'
import { guideAddress } from '@nexgile/agent-spec/guides'
import type { StudioRuntime } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { DangerButton, Notice, SecondaryButton } from '../../pages/page-parts'
import { useShellHash } from '../../shell/router'
import { LINK } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { ShellLink } from '../../shell/ShellLink'
import { useKeptOpen } from '../kept-place'
import { studioHostedPath, studioTrialPath } from '../paths'
import { Belongs, mayOnThing } from '../units/Belongs'
import type { RuntimeAction } from './dialogs'
import { NUMBER_DAYS, Numbers } from './Numbers'
import { clockLine, stateLine, STATES, takesWords, troubleLines } from './runtime-words'

const TONES: Readonly<Record<StudioRuntime['state'], string>> = {
  connected: 'border-success/40 text-success', waiting: 'border-info/50 text-info', silent: 'border-destructive/40 text-destructive', taken_back: 'border-border text-secondary',
}

/** So many areas stand on the card of a Runtime that has more, so that its buttons are not below hundreds of lines. */
const FIRST_AREAS = 12
/** A Runtime tells Studio of no more (`StudioRuntime`). */
const MOST_AREAS = 200

/** `seesAll`: no package is left out for this person. Others read it in words that are true either way, and so learn of nothing that is shut to them. */
function Areas({ of, areas, seesAll }: { of: string; areas: StudioRuntime['areas']; seesAll: boolean }) {
  const { t } = useTranslation()
  const [showsAll, setShowsAll] = useKeptOpen(`areas ${of}`)
  const isLong = areas.length > FIRST_AREAS
  return (
    <>
      <ul role="list" className="flex min-w-0 flex-col gap-2">
        {(isLong && !showsAll ? areas.slice(0, FIRST_AREAS) : areas).map(({ id, isTest, open, active }) => (
          <li key={id} className="min-w-0 text-label-sm" data-runtime-area={id}>
            <p className="flex min-w-0 flex-wrap items-baseline gap-x-2">
              <span className="font-medium wrap-anywhere">{id}</span>
              {isTest && <span className="rounded border border-border px-1.5 text-secondary">{t('studio.runtimes.areas.forTests')}</span>}
              <span className="text-secondary">{t('studio.runtimes.areas.open', { count: open, formatted: formatNumber(open) })}</span>
            </p>
            <p className="text-secondary wrap-anywhere">{active.length > 0 ? t('studio.runtimes.areas.active', { packages: formatList(active.map((one) => `${one.package} ${one.version}`)) }) : t(seesAll ? 'studio.runtimes.areas.nothingActive' : 'studio.runtimes.areas.nothingActiveSeen')}</p>
          </li>
        ))}
      </ul>
      {isLong && (
        <button
          type="button" aria-expanded={showsAll} onClick={() => setShowsAll(!showsAll)} data-runtime-areas-all=""
          className="self-start rounded text-label-sm font-medium text-accent outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent"
        >
          {showsAll ? t('studio.runtimes.areas.first', { number: formatNumber(FIRST_AREAS) }) : t('studio.runtimes.areas.all', { number: formatNumber(areas.length) })}
        </button>
      )}
      {areas.length >= MOST_AREAS && <p className="text-label-sm text-secondary" data-runtime-areas-most="">{t('studio.runtimes.areas.most', { number: formatNumber(MOST_AREAS) })}</p>}
    </>
  )
}

export interface RuntimeCardProps {
  runtime: StudioRuntime
  client: StudioClient
  orgId: string
  orgSlug: string
  /** Whether their role manages Runtimes. For one of a unit, their place in the unit counts too. */
  mayManage: boolean
  now: number
  onAction(action: RuntimeAction): void
  onPlaced(): void
}

export function RuntimeCard({ runtime, client, orgId, orgSlug, mayManage: roleManages, now, onAction, onPlaced }: RuntimeCardProps) {
  const { t } = useTranslation()
  const isAsked = useShellHash() === `#${runtime.id}`
  const heading = useRef<HTMLHeadingElement>(null)
  // The address names this one: the page opens at it
  useEffect(() => {
    if (isAsked) heading.current?.focus()
  }, [isAsked])
  const [showsNumbers, setShowsNumbers] = useKeptOpen(`numbers ${runtime.id}`)
  const { id, name, state, version, codeExpiresAt, pairedAt, clockBehindMs, health, areas, takes } = runtime
  const clock = clockLine(t, clockBehindMs)
  const troubles = troubleLines(t, health?.troubles ?? [])
  const hasSaidMore = version !== null
  const isPaired = pairedAt !== null
  // the one that Nexgile runs for a first try has a page of its own, with what can be done with it
  const isTrial = runtime.isTrial === true
  // and so has the one for real work
  const isHosted = runtime.isHosted === true
  const mayManage = roleManages && !isTrial && !isHosted && mayOnThing(runtime, 'manage')
  return (
    <li className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-raised p-4 shadow-lift-1" data-runtime={id} data-state={state}>
      <div className="flex min-w-0 items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-tint text-accent"><Server aria-hidden="true" className="size-5" /></span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
            <h2 ref={heading} tabIndex={-1} dir="auto" className="min-w-0 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-accent text-label-lg font-semibold wrap-anywhere">{name}</h2>
            <span className={`rounded-full border px-2 py-0.5 text-label-sm ${TONES[state]}`} data-runtime-state="">{t(STATES[state])}</span>
            {isTrial && <span className="rounded-full border border-info/50 bg-info-tint px-2 py-0.5 text-label-sm text-info" data-runtime-trial="">{t('studio.runtimes.trial')}</span>}
            {isHosted && <span className="rounded-full border border-info/50 bg-info-tint px-2 py-0.5 text-label-sm text-info" data-runtime-hosted="">{t('studio.runtimes.hosted')}</span>}
          </div>
          <p className="text-label-sm text-secondary wrap-anywhere" data-runtime-line="">{stateLine(t, runtime, now)}</p>
          {isPaired && codeExpiresAt && <p className="text-label-sm text-secondary">{t('studio.runtimes.line.replaced')}</p>}
          {hasSaidMore && <p className="text-label-sm text-secondary wrap-anywhere">{t('studio.runtimes.line.version', { version })}</p>}
        </div>
      </div>

      {!isTrial && <Belongs client={client} what="runtime" id={id} name={name} unit={runtime.unit} mayPlace={mayManage} onPlaced={onPlaced} />}
      {state === 'connected' && health && !health.ready && <Notice>{health.parts.length > 0 ? t('studio.runtimes.health.parts', { parts: formatList(health.parts) }) : t('studio.runtimes.health.stopping')}</Notice>}
      {clock && <Notice><span data-runtime-clock="">{clock} {t('studio.runtimes.clock.why')}</span></Notice>}
      {troubles.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1 rounded-md border border-border bg-sunken px-3 py-2 text-label-sm" data-runtime-troubles={troubles.length}>
          <p className="font-medium">{t('studio.runtimes.trouble.title')}</p>
          <ul className="list-disc ps-5">
            {troubles.map(({ about, count, text }) => <li key={about} className="wrap-anywhere" data-trouble={about}>{count > 1 ? t('studio.runtimes.trouble.times', { text, times: formatNumber(count) }) : text}</li>)}
          </ul>
        </div>
      )}

      {hasSaidMore && (
        <div className="flex min-w-0 flex-col gap-2">
          <h3 className="text-label-sm font-semibold">{state === 'connected' ? t('studio.runtimes.areas.title') : t('studio.runtimes.areas.titleLast')}</h3>
          <Areas of={id} areas={areas} seesAll={roleManages} />
          <p className="text-label-sm text-secondary">{takes.length > 0 ? t('studio.runtimes.takes.some', { what: formatList(takesWords(t, takes)) }) : t('studio.runtimes.takes.nothing')}</p>
          {isPaired && !isTrial && !isHosted && !(takes.includes('tests') && areas.some(({ isTest }) => isTest)) && (
            <p className="text-label-sm text-secondary" data-runtime-no-tests="">
              {t('studio.runtimes.noTests')}{' '}
              <a href={guideAddress('connect-studio#the-tests-of-a-draft')} target="_blank" rel="noreferrer noopener" className={`${LINK} inline-flex items-center gap-1`}>{t('studio.runtimes.noTestsHow')}<ExternalLink aria-hidden="true" className="size-3.5" /></a>
            </p>
          )}
        </div>
      )}
      {hasSaidMore && (
        <div className="flex min-w-0 flex-col gap-2">
          <button
            type="button" aria-expanded={showsNumbers} onClick={() => setShowsNumbers(!showsNumbers)} data-runtime-numbers=""
            className="flex items-center gap-1 self-start rounded text-label-sm font-medium text-accent outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <ChevronRight aria-hidden="true" className={`size-4 shrink-0 ${showsNumbers ? 'rotate-90' : 'rtl:rotate-180'}`} />
            {t('studio.runtimes.numbers.title', { count: NUMBER_DAYS })}
          </button>
          {showsNumbers && <Numbers client={client} orgId={orgId} runtimeId={id} />}
        </div>
      )}

      {isHosted && <ShellLink href={studioHostedPath(orgSlug)} className="self-start border-t border-border pt-3 text-label font-medium text-accent hover:text-foreground" data-hosted-link="">{t('studio.runtimes.hostedPage')}</ShellLink>}
      {isTrial && <ShellLink href={studioTrialPath(orgSlug)} className="self-start border-t border-border pt-3 text-label font-medium text-accent hover:text-foreground" data-trial-link="">{t('studio.runtimes.trialPage')}</ShellLink>}
      {mayManage && (
        <div role="group" aria-label={t('studio.runtimes.actionsOf', { name })} className="flex flex-wrap gap-2 border-t border-border pt-3">
          <SecondaryButton onClick={() => onAction('code')} data-runtime-action="code">{t('studio.runtimes.code.make')}</SecondaryButton>
          <SecondaryButton onClick={() => onAction('rename')} data-runtime-action="rename">{t('studio.runtimes.rename.button')}</SecondaryButton>
          {(isPaired || codeExpiresAt) && <DangerButton onClick={() => onAction('takeBack')} data-runtime-action="takeBack">{isPaired ? t('studio.runtimes.takeBack.button') : t('studio.runtimes.takeBack.buttonCode')}</DangerButton>}
          <DangerButton onClick={() => onAction('remove')} data-runtime-action="remove">{t('studio.runtimes.remove.button')}</DangerButton>
        </div>
      )}
    </li>
  )
}
