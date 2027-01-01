/** Small pieces of the page Alerts and incidents: how one stands, with a sign and a word, a link outside, and what could not be read. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleCheck, CircleHelp, CircleSlash, Clock, MessageCircleQuestion, SearchCheck, type LucideIcon } from 'lucide-react'
import type { IncidentRow, IncidentState } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { RequestError } from '../../notifications/RequestError'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { FOCUS, LINK } from '../looks'
import { incidentProblem } from './problems'
import { STATE_KEYS } from './words'

export { CARD, FIELD, FOCUS, LABEL, LINK } from '../looks'
export const MARK = 'inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-label-sm font-medium'
export const HEADING = 'text-label-lg font-semibold'
/** A button in a line of text or at the head of a card. */
export const SMALL_BUTTON = 'min-h-8 px-3 pointer-coarse:min-h-11'

const STATE: Readonly<Record<IncidentState, { icon: LucideIcon; look: string }>> = {
  waiting: { icon: Clock, look: 'bg-sunken text-secondary' }, looking: { icon: SearchCheck, look: 'bg-accent-tint text-accent' }, needs_you: { icon: MessageCircleQuestion, look: 'bg-info-tint text-info' },
  reported: { icon: CircleCheck, look: 'bg-success-tint text-success' }, not_looked: { icon: CircleSlash, look: 'bg-sunken text-secondary' }, failed: { icon: CircleHelp, look: 'bg-destructive-tint text-destructive' },
}
export function StateMark({ incident }: { incident: Pick<IncidentRow, 'state' | 'found'> }) {
  const { t } = useTranslation()
  const isUnknown = incident.state === 'reported' && incident.found === false
  const { icon: Icon, look } = isUnknown ? { icon: CircleHelp, look: 'bg-info-tint text-info' } : STATE[incident.state]
  return <span className={`${MARK} ${look}`} data-incident-state={incident.state}><Icon aria-hidden="true" className="size-3.5 shrink-0" />{t(isUnknown ? 'web.incidents.state.notKnown' : STATE_KEYS[incident.state])}</span>
}
/** Whether its alarms go on. */
export function OverMark({ overAt }: Pick<IncidentRow, 'overAt'>) {
  const { t } = useTranslation()
  return <span className={`${MARK} ${overAt ? 'bg-sunken text-secondary' : 'bg-destructive-tint text-destructive'}`} data-incident-over={overAt !== null}>{t(overAt ? 'web.incidents.over' : 'web.incidents.goesOn')}</span>
}

/** A page that an agent or an alarm named: the platform has checked where it leads. */
export function OutsideLink({ url, children, name }: { url: string; children: string; name?: string }) {
  return <a href={url} target="_blank" rel="noreferrer noopener nofollow" dir="auto" className={`rounded-sm py-1 font-medium text-accent underline decoration-transparent underline-offset-2 hover:decoration-current ${FOCUS}`} data-outside={name}>{written(children)}</a>
}
export const Source = ({ source }: { source: { name: string; url?: string | undefined } }) =>
  source.url ? <OutsideLink url={source.url} name="source">{source.name}</OutsideLink> : <span dir="auto" className="text-secondary" data-source="">{written(source.name)}</span>

/** A page of this app that the platform gave as a whole address. */
export function AppLink({ link, children, ...data }: { link: string; children: string } & Record<`data-${string}`, string>) {
  const url = new URL(link, window.location.origin)
  return <ShellLink href={`${url.pathname}${url.search}${url.hash}`} className={LINK} {...data}>{children}</ShellLink>
}

/** What could not be read, and a way to try again. */
export function NotRead({ error, reading, onRetry }: { error: unknown; reading: boolean; onRetry(): void }) {
  const { t } = useTranslation()
  const { key, values, silent } = incidentProblem(error)
  if (silent) return null
  return (
    <Notice>
      <span className="flex flex-wrap items-center justify-between gap-2" data-not-read="">
        <span className="min-w-0 wrap-anywhere">{t(key, values)}</span>
        <SecondaryButton onClick={onRetry} disabled={reading} className="min-h-9" data-try-again="">{t('cloud.common.tryAgain')}</SecondaryButton>
      </span>
    </Notice>
  )
}
/** Why something that somebody pressed did not happen. */
export const Refused = ({ error }: { error: unknown }): ReactNode => (error === null ? null : <div data-refused=""><RequestError problem={incidentProblem(error)} /></div>)
