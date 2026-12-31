/**
 * How the platform reaches a database, in the form of its connection (WIS-4): it calls it itself, or a relay in the company's own network does
 * (docs/cloud/inner-systems.md). What the relays offer is in a file that somebody else changes on a server, so it is read again while this is open.
 */
import { useTranslation } from 'react-i18next'
import { fitsRelaySystem, type DataConnection, type DataSystem, type NetworkRelay, type NetworkSystem } from '@nexgile/platform-client'
import { guidePath } from '../../guides/guides'
import { Notice } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { problemKey } from '../../settings/pages/private-network-model'
import { platform } from '../../shell/platform'
import { Labelled, saidOf } from '../Labelled'
import { FIELD, LINK } from '../looks'
import { useAnswer } from '../use-answer'
import { NotRead } from './parts'
import { NONE_CHOSEN, type PlaceForm } from './place-form'

const REREAD_MS = 10_000
/** A relay offers at most a few hundred; an organisation has a few of them. */
const PAGES_MAX = 20

interface Offered {
  relays: NetworkRelay[]
  systems: NetworkSystem[]
}
async function allOffered(orgId: string, signal: AbortSignal): Promise<Offered> {
  const all: Offered = { relays: [], systems: [] }
  let cursor: string | null = null
  for (let page = 0; page < PAGES_MAX; page++) {
    const answer: { relays: NetworkRelay[]; items: NetworkSystem[]; nextCursor: string | null } = await platform.call('network.systems.list', { params: { orgId }, query: { limit: 100, ...(cursor && { cursor }) } }, { signal })
    all.relays = answer.relays
    all.systems.push(...answer.items)
    cursor = answer.nextCursor
    if (cursor === null) break
  }
  return all
}

/** Those that can be a database of this kind. A name that a workspace cannot use is no matter here: the platform calls the relay itself. */
export const databasesOf = ({ systems }: Pick<Offered, 'systems'>, system: DataSystem): NetworkSystem[] => systems.filter((one) => one.problem !== 'gone' && fitsRelaySystem(system, one))
const troubleOf = ({ problem }: Pick<NetworkSystem, 'problem'>): string | null => (problem === null || problem === 'name_taken' ? null : problem)

interface RelayPlaceProps {
  id: string
  orgId: string
  form: PlaceForm
  before: DataConnection | null
  /** Whoever may open systems of the network for workspaces, while that part of the product is on. */
  mayChoose: boolean
  busy: boolean
  problem: string | null
  onChange(next: Partial<PlaceForm>): void
}
export function RelayPlace({ id, orgId, form, before, mayChoose, busy, problem, onChange }: RelayPlaceProps) {
  const { t } = useTranslation()
  const isBehind = form.behind !== null
  return (
    <>
      <Labelled id={`${id}-reach`} label={t('web.data.relay.reach')} hint={t(isBehind ? 'web.data.relay.throughHint' : 'web.data.relay.directHint')}>
        <select {...saidOf(`${id}-reach`, true, null)} value={isBehind ? 'relay' : 'direct'} disabled={busy} onChange={({ target }) => onChange({ behind: target.value === 'relay' ? NONE_CHOSEN : null, certificateName: '' })} className={`${FIELD} h-9 w-full`} data-field="reach">
          <option value="direct">{t('web.data.relay.direct')}</option>
          <option value="relay" disabled={!mayChoose}>{t('web.data.relay.through')}</option>
        </select>
      </Labelled>
      {isBehind && (mayChoose ? <Which id={id} orgId={orgId} form={form} before={before} busy={busy} problem={problem} onChange={onChange} /> : <div data-relay-locked=""><Notice tone="info">{t('web.data.relay.locked')}</Notice></div>)}
    </>
  )
}

function Which({ id, orgId, form, before, busy, problem, onChange }: Omit<RelayPlaceProps, 'mayChoose'>) {
  const { t } = useTranslation()
  const { value: offered, error, reading, again } = useAnswer(orgId, (signal) => allOffered(orgId, signal))
  usePeriodicRefresh(() => { if (!reading) again() }, REREAD_MS)
  if (!offered) return error === null ? <p role="status" className="text-label-sm text-secondary">{t('web.data.reading')}</p> : <NotRead error={error} reading={reading} onRetry={again} />
  const found = databasesOf(offered, form.system)
  if (found.length === 0) {
    return (
      <p role="status" className="flex min-w-0 flex-col items-start gap-1 text-label-sm text-secondary" data-relay-none={offered.relays.length === 0 ? 'no-relay' : 'none-fits'}>
        <span>{t(offered.relays.length === 0 ? 'web.data.relay.noRelay' : 'web.data.relay.noneFits')}</span>
        <a href={guidePath('inner-systems')} target="_blank" rel="noreferrer noopener" className={LINK}>{t('web.settings.systems.guide')}</a>
      </p>
    )
  }
  const names = new Map(offered.relays.map((relay) => [relay.id, relay.name]))
  const chosen = found.find((one) => one.id === form.behind?.systemId)
  const trouble = chosen ? troubleOf(chosen) : null
  const hint = chosen ? t(chosen.signsIn ? 'web.data.relay.signsIn' : 'web.data.relay.passesOn') : ''
  const isMoved = chosen !== undefined && before?.relay?.systemId === chosen.id && before.relay.isChanged
  const pick = (systemId: string) => {
    const one = found.find((other) => other.id === systemId)
    onChange({ behind: one ? { systemId, kind: one.kind, signsIn: one.signsIn } : NONE_CHOSEN, certificateName: '' })
  }
  return (
    <>
      <Labelled id={`${id}-relay`} label={t('web.data.relay.which')} hint={hint} problem={problem}>
        <select {...saidOf(`${id}-relay`, hint !== '', problem)} value={chosen?.id ?? ''} disabled={busy} onChange={({ target }) => pick(target.value)} className={`${FIELD} h-9 w-full`} data-field="relaySystemId">
          <option value="">{t('web.data.relay.choose')}</option>
          {found.map((one) => <option key={one.id} value={one.id}>{t(names.size > 1 ? 'web.data.relay.optionThrough' : 'web.data.relay.option', { name: one.name, address: one.address, relay: names.get(one.relayId) ?? '' })}</option>)}
        </select>
      </Labelled>
      {trouble !== null && <p className="text-label-sm text-destructive" data-relay-trouble={trouble}>{t(problemKey(trouble))}</p>}
      {isMoved && <div data-relay-moved=""><Notice tone="info">{t('web.data.relay.moved')}</Notice></div>}
      {chosen && !chosen.signsIn && chosen.hosts.length > 1 && (
        <Labelled id={`${id}-certificate-name`} label={t('web.data.relay.certificateName')} hint={t('web.data.relay.certificateNameHint')}>
          <select {...saidOf(`${id}-certificate-name`, true, null)} value={form.certificateName} disabled={busy} onChange={({ target }) => onChange({ certificateName: target.value })} className={`${FIELD} h-9 w-full`} data-field="certificate-name">
            <option value="">{t('web.data.relay.firstName')}</option>
            {chosen.hosts.map((host) => <option key={host} value={host}>{host}</option>)}
          </select>
        </Labelled>
      )}
    </>
  )
}
