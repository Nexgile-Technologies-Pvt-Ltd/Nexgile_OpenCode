/**
 * `/o/:orgSlug/settings/new-parts` (RDY-1, docs/agents/new-parts.md#new-parts-of-an-organisation): the 17 groups of new parts of Studio. Everybody in the
 * organisation sees what is on. Its Owners and Admins turn on what Nexgile opened, turn it off, and ask for the rest. Below them stands whether all of them
 * get along (RDY-2).
 */
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { memberAllows, type StudioGapsGroup, type StudioPart, type StudioParts } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { Notice } from '../../pages/page-parts'
import { SettingsTableSkeleton } from '../../settings/components/SettingsLoading'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { SettingsColumn, SettingsPageHeading } from '../../settings/components/SettingsPageHeading'
import { FeatureDisabledPage } from '../../shell/FlagGate'
import { flagsStore, followUntil, useFlagOffByDefault } from '../../shell/flags'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Problem, SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { studioRuntimesPath } from '../paths'
import { useStore } from '../units/store'
import { useWhileOn } from '../while-on'
import { AskDialog, TurnDialog } from './dialogs'
import { Measured } from './Measured'
import { partsHere, stateOf } from './part-words'
import { COLUMNS, PartRow } from './PartRow'

const REFRESH_MS = 30_000

const withPart = (all: StudioParts, part: StudioPart): StudioParts => ({ ...all, parts: all.parts.map((one) => (one.part === part.part ? part : one)) })

export function OpenParts({ client }: { client: StudioClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId } = org
  const ask = useCallback(() => client.call('studio.parts.list', { params: { orgId } }), [client, orgId])
  const [{ value, error, reading }, store] = useStore<StudioParts>(ask)
  const [open, setOpen] = useState<{ name: StudioGapsGroup; to: 'turn' | 'ask' } | null>(null)
  const [said, setSaid] = useState('')
  usePeriodicRefresh(() => { if (open === null) void store.read() }, REFRESH_MS)
  const isOff = useWhileOn(error, orgId)
  if (isOff) return isOff

  const parts = partsHere(value?.parts ?? [])
  const states = parts.map(({ now }) => stateOf(now))
  const countOf = (...of: string[]) => formatNumber(states.filter((state) => of.includes(state)).length)
  const mayTurn = memberAllows(org, 'org.update')
  const chosen = open && parts.find(({ name }) => name === open.name)
  const set = (part: StudioPart) => void store.act(async () => withPart(store.getSnapshot().value!, part))
  const dialog = chosen && {
    client, orgId, part: chosen, onClose: () => setOpen(null), onPart: set,
    onDone: (part: StudioPart) => {
      set(part)
      setOpen(null)
      setSaid(t(open!.to === 'ask' ? 'studio.parts.isAsked' : part.isOn ? 'studio.parts.isOn' : 'studio.parts.isOff', { name: chosen.about.title }))
      if (open!.to === 'turn') void followUntil(orgId, () => flagsStore.isSetOn(orgId, `studio.gaps.${chosen.name}`) === part.isOn)
    },
  }
  return (
    <SettingsColumn className="@container">
      <div data-studio-parts={parts.length} data-ready={value ? '' : undefined}>
        <SettingsPageHeading title={t('web.settings.studioParts.title')}>{t('studio.parts.intro')}</SettingsPageHeading>
      </div>
      {error !== null && <Problem error={error} reading={reading} onRetry={() => void store.read()} />}
      {!value && error === null && <LoadingRows label={t('studio.parts.reading')} />}
      <SaidHere isResult>{said && <p className="rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-label-sm" data-parts-said="">{said}</p>}</SaidHere>
      {value?.runtimes === 0 && (
        <Notice tone="info">
          <span data-parts-no-runtime="">{t('studio.parts.noRuntime')}</span> <ShellLink href={studioRuntimesPath(org.slug)} className={`${LINK} underline underline-offset-2`}>{t('studio.parts.connect')}</ShellLink>
        </Notice>
      )}
      {value && (
        <div className="flex min-w-0 flex-col gap-2">
          <p className="text-label-sm text-secondary" data-parts-count="">{t('studio.parts.count', { on: countOf('on'), open: countOf('open'), closed: countOf('closed', 'no_place') })}</p>
          <div className="min-w-0 rounded-xl border border-border bg-raised">
            <div aria-hidden="true" className={`hidden border-b border-border px-4 py-2 text-label-sm font-medium text-secondary ${COLUMNS}`}>
              <span>{t('studio.parts.column.group')}</span><span>{t('studio.parts.column.does')}</span><span>{t('studio.parts.column.tried')}</span><span />
            </div>
            <ul aria-label={t('studio.parts.all')}>
              {parts.map((part) => <PartRow key={part.name} part={part} mayTurn={mayTurn} onTurn={() => { setSaid(''); setOpen({ name: part.name, to: 'turn' }) }} onAsk={() => { setSaid(''); setOpen({ name: part.name, to: 'ask' }) }} />)}
            </ul>
          </div>
        </div>
      )}
      {value && <Measured />}
      {dialog && open.to === 'turn' && <TurnDialog {...dialog} hasRuntime={value!.runtimes > 0} />}
      {dialog && open.to === 'ask' && <AskDialog {...dialog} />}
    </SettingsColumn>
  )
}

export default function PartsPage() {
  const org = useCurrentOrg()
  const state = useFlagOffByDefault('studio.enabled', org.orgId)
  if (state === 'wait') return <SettingsColumn><SettingsTableSkeleton /></SettingsColumn>
  return state === 'on' ? <OpenParts key={org.orgId} client={platform} /> : <FeatureDisabledPage flag="studio.enabled" />
}
