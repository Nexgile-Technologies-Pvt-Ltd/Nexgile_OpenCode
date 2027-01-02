/**
 * `/o/<slug>/settings/databases` (WIS-4, docs/cloud/data-connections.md): the databases and warehouses of an organisation that a chat can ask. Owners and
 * admins connect them, say what may be seen and look at the record. Whoever may ask sees those that are open for them. `?connection=` names the one that is open.
 */
import { useCallback, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Database, NotebookPen, Plus } from 'lucide-react'
import { DATA_SYSTEMS, isDataApp, type DataConnection, type DataConnectionPatch, type DataSystem } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmByTyping } from '../../settings/components/ConfirmByTyping'
import { ListEmpty, ListSearch } from '../../settings/components/SettingsList'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { SaidUnderHeading, SettingsColumn, SettingsPageHeading } from '../../settings/components/SettingsPageHeading'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { nameProps, shortName } from '../../shell/display'
import { FeatureDisabledPage } from '../../shell/FlagGate'
import { flagsStore, useSetFlag } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, wayFromHere, useShellSearch } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { KnowledgeGuide } from '../KnowledgeGuide'
import { LINK } from '../looks'
import { useAnswer } from '../use-answer'
import { useStep } from '../use-step'
import { AppsCard } from './AppsCard'
import { BudgetCard } from './BudgetCard'
import { CheckCard } from './CheckCard'
import { CallsCard } from './CallsCard'
import { ConnectDialog } from './ConnectDialog'
import { CostsCard } from './CostsCard'
import { keptPagesPath } from './kept-path'
import { KnownCard } from './KnownCard'
import { LimitsCard } from './LimitsCard'
import { NotesCard } from './NotesCard'
import { OwnAccountCard } from './OwnAccountCard'
import { Facts, NotRead, Pill, Refused } from './parts'
import { CONNECT_PART, dataSettingsPath } from './paths'
import { PeopleCard } from './PeopleCard'
import { RecordCard } from './RecordCard'
import { RowsCard } from './RowsCard'
import { SeenCard } from './SeenCard'
import { TryCard } from './TryCard'
import { DATABASE_PART, dataProblem, stateOf, systemTitle } from './words'
import { holdsWords } from '../../shell/find-words'

/** A check runs, and shows by itself when it is over. */
const CHECKING_MS = 2_000
const REREAD_MS = 30_000
const SEARCH_FROM = 8
/**
 * Who sees which rows is chosen with the company map. A rule that is there holds without it, and whoever looks after it can go on with it (ACR-5). Systems that are no database are connected with
 * it, and nobody sees or asks one without it (ACR-8).
 */
const MAP_FLAG = 'cloud.company_map'
const hasRule = ({ rows }: Pick<DataConnection, 'rows'>): boolean => rows.by !== 'everyone'

export default function DataPage() {
  const { orgId, slug } = useCurrentOrg()
  const id = new URLSearchParams(useShellSearch()).get(DATABASE_PART)
  const [isOff, setOff] = useState(false)
  const onOff = useCallback(() => {
    setOff(true)
    void flagsStore.load(orgId)
  }, [orgId])
  if (isOff) return <FeatureDisabledPage flag="cloud.data_agent" />
  return <SettingsColumn>{id ? <OneConnection key={`${orgId}|${id}`} connectionId={id} slug={slug} onOff={onOff} /> : <Connections key={orgId} slug={slug} onOff={onOff} />}</SettingsColumn>
}

interface PartProps {
  slug: string
  onOff(): void
}

function Connections({ slug, onOff }: PartProps) {
  const { t } = useTranslation()
  const { orgId, personal } = useCurrentOrg()
  const [text, setText] = useState('')
  // the company map leads here with the system that somebody wants to connect
  const asked = new URLSearchParams(useShellSearch()).get(CONNECT_PART)
  /** The system that the form begins with. Null: nobody connects one now. */
  const [connecting, setConnecting] = useState<DataSystem | 'usual' | null>(asked === null ? null : (DATA_SYSTEMS.find((one) => one === asked) ?? 'usual'))
  const closeForm = () => {
    setConnecting(null)
    if (asked !== null) navigateShell(dataSettingsPath(slug), { replace: true })
  }
  const read = useAnswer(orgId, (signal) => platform.call('data.list', { params: { orgId } }, { signal }).catch((error: unknown) => { if (dataProblem(error).isOff) onOff(); throw error }))
  const { value } = read
  const items = value?.items ?? []
  usePeriodicRefresh(read.again, items.some(({ isChecking }) => isChecking) ? CHECKING_MS : REREAD_MS)
  const words = text.trim()
  const found = items.filter((one) => holdsWords(words, one.name, one.about, systemTitle(one)))
  const manages = value?.may.manage ?? false
  const isMapOn = useSetFlag(MAP_FLAG, orgId)
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SettingsPageHeading title={t('web.settings.databases.title')}>{t(manages ? 'web.data.list.about' : 'web.data.list.aboutAsker')}</SettingsPageHeading>
        {manages && <PrimaryButton className="min-h-9 gap-2 max-sm:w-full" aria-haspopup="dialog" onClick={() => setConnecting('usual')} data-connect=""><Plus aria-hidden="true" className="size-4" />{t('web.data.form.title')}</PrimaryButton>}
      </div>
      <SaidUnderHeading />
      {read.error !== null && <NotRead error={read.error} reading={read.reading} onRetry={read.again} />}
      {!value && read.error === null && <p role="status" className="text-label text-secondary">{t('web.data.reading')}</p>}
      {value && (
        <SettingsCard id="data-connections" title={t('web.data.list.title')} icon={Database} toolbar={items.length >= SEARCH_FROM ? <ListSearch label={t('web.data.list.search')} value={text} onChange={setText} /> : undefined}>
          {found.length === 0
            ? <ListEmpty icon={Database} title={t(items.length > 0 ? 'web.data.list.noneFound' : 'web.data.list.none')}>{items.length > 0 ? null : t(manages ? 'web.data.list.noneAbout' : 'web.data.list.noneAsker')}</ListEmpty>
            : <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border" data-connections="">{found.map((connection) => <Row key={connection.id} connection={connection} href={dataSettingsPath(slug, connection.id)} />)}</ul>}
        </SettingsCard>
      )}
      {manages && isMapOn && <AppsCard onConnect={setConnecting} />}
      {manages && items.length > 0 && ((isMapOn && !personal) || items.some(hasRule)) && <KnownCard key={orgId} />}
      {items.length > 0 && <ShellLink href={keptPagesPath(slug)} className={`${LINK} self-start text-label`} data-to-kept="">{t('web.data.panel.kept')}</ShellLink>}
      {connecting !== null && value && manages && (
        <ConnectDialog
          before={null} system={connecting === 'usual' || (isDataApp(connecting) && !isMapOn) ? null : connecting} hasApps={isMapOn} mayBePlain={value.mayBePlain} onClose={closeForm} onChange={async () => {}}
          onConnect={async (body) => {
            const leadOn = wayFromHere()
            const { connection } = await platform.call('data.create', { params: { orgId }, body })
            setConnecting(null)
            leadOn(dataSettingsPath(slug, connection.id))
          }}
        />
      )}
      <KnowledgeGuide part="databases" />
    </>
  )
}

function Row({ connection, href }: { connection: DataConnection; href: string }) {
  const { t } = useTranslation()
  const { name, about, account, catalogue, audience, may } = connection
  const said = [systemTitle(connection), account, catalogue && t('web.data.list.tables', { count: catalogue.tables, number: formatNumber(catalogue.tables) }), may.manage && audience === 'people' && t('web.data.list.forSome')].filter(Boolean).join(' · ')
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3" data-connection={name}>
      <span className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
        <ShellLink href={href} className={`${LINK} self-start text-label wrap-anywhere`} data-open-connection="" {...nameProps(name)} />
        <span className="text-label-sm text-secondary wrap-anywhere">{said}</span>
        {about && <span className="text-label-sm text-secondary wrap-anywhere" dir="auto">{about}</span>}
      </span>
      <Pill said={stateOf(connection)} />
    </li>
  )
}

function OneConnection({ connectionId, slug, onOff }: PartProps & { connectionId: string }) {
  const { t } = useTranslation()
  const { orgId, personal } = useCurrentOrg()
  const params = { orgId, connectionId }
  const [dialog, setDialog] = useState<'place' | 'delete' | null>(null)
  const read = useAnswer(connectionId, async (signal) => {
    try {
      return (await platform.call('data.get', { params }, { signal })).connection
    } catch (error) {
      if (dataProblem(error).isOff) onOff()
      throw error
    }
  })
  const { value: connection } = read
  const { busy, error, run } = useStep()
  usePeriodicRefresh(() => { if (!read.reading) read.again() }, connection?.isChecking ? CHECKING_MS : REREAD_MS)
  const manages = connection?.may.manage ?? false
  const isMapOn = useSetFlag(MAP_FLAG, orgId)
  // only whoever looks after them can change where one is, so only they ask whether it may go without encryption
  const list = useAnswer(manages ? orgId : null, (signal) => platform.call('data.list', { params: { orgId } }, { signal }))
  const save = async (body: DataConnectionPatch) => {
    try {
      read.put((await platform.call('data.update', { params, body })).connection)
    } catch (refused) {
      // what is on the page is old: the next answer has what somebody else did
      if (dataProblem(refused).isOld) read.again()
      throw refused
    }
  }
  const change = (body: Omit<DataConnectionPatch, 'expectedVersion'>) => save({ ...body, expectedVersion: connection!.version })
  const back = (
    <ShellLink href={dataSettingsPath(slug)} className="inline-flex items-center gap-1.5 self-start text-label-sm text-secondary no-underline hover:text-foreground max-sm:min-h-11" data-back="">
      <ArrowLeft aria-hidden="true" className="size-4 shrink-0 rtl:rotate-180" />{t('web.data.one.back')}
    </ShellLink>
  )
  if (!connection) {
    const isGone = read.error !== null && dataProblem(read.error).gone
    return (
      <>
        {back}
        {isGone
          ? <SettingsPageHeading title={t('web.data.one.goneTitle')}>{t('web.data.one.goneAbout')}</SettingsPageHeading>
          : read.error !== null ? <NotRead error={read.error} reading={read.reading} onRetry={read.again} /> : <p role="status" className="text-label text-secondary">{t('web.data.reading')}</p>}
      </>
    )
  }
  const { name, about, state, catalogue, relay } = connection
  const isPaused = state === 'paused'
  return (
    <>
      <div className="flex min-w-0 flex-col gap-3">
        {back}
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col items-start gap-2">
            <SettingsPageHeading title={<span className="wrap-anywhere" {...nameProps(name)} />}>{about || null}</SettingsPageHeading>
            <Pill said={stateOf(connection)} name="connection" />
          </div>
          {manages && (
            <div className="flex min-w-0 flex-wrap gap-2">
              <SecondaryButton disabled={busy} onClick={() => run(() => change({ isPaused: !isPaused }))} data-pause={String(!isPaused)}>{t(isPaused ? 'web.data.one.goOn' : 'web.data.one.pause')}</SecondaryButton>
              <SecondaryButton aria-haspopup="dialog" disabled={busy || list.value === null} onClick={() => setDialog('place')} data-change-place="">{t('web.data.change')}</SecondaryButton>
              <DangerButton aria-haspopup="dialog" disabled={busy} onClick={() => setDialog('delete')} data-delete="">{t('web.data.one.delete')}</DangerButton>
            </div>
          )}
        </div>
      </div>
      <Refused error={error} />
      {isPaused && <Notice tone="info">{t('web.data.one.isPaused')}</Notice>}
      {!isPaused && relay && (relay.isGone || relay.isChanged) && <div data-relay-now={relay.isGone ? 'gone' : 'changed'}><Notice>{t(relay.isGone ? 'web.data.relay.isGone' : 'web.data.relay.isChanged')}</Notice></div>}
      {manages && state === 'choose' && catalogue && <Notice tone="info">{t('web.data.one.chooseNow')}</Notice>}
      <SettingsCard id="data-facts" title={t('web.data.one.title')} icon={Database}><Facts connection={connection} /></SettingsCard>
      {manages && <CheckCard connection={connection} onCheck={async () => read.put((await platform.call('data.check', { params })).connection)} onConfirm={() => change({ confirmsReading: true })} />}
      <SeenCard connection={connection} isReading={read.reading} onSave={change} onOld={read.again} />
      {connection.rows.by === 'own_account' && <OwnAccountCard connection={connection} onChanged={read.put} />}
      {manages && ((isMapOn && !personal) || hasRule(connection)) && (
        <>
          <RowsCard connection={connection} isReading={read.reading} onSave={change} onOld={read.again} />
          {list.value && <TryCard connection={connection} connections={list.value.items} />}
        </>
      )}
      {connection.calls ? <CallsCard connection={connection} calls={connection.calls} onSave={change} /> : <LimitsCard connection={connection} onSave={change} />}
      {manages && !personal && <PeopleCard connection={connection} onSave={change} />}
      {connection.budget && <BudgetCard connection={connection} budget={connection.budget} onSave={change} />}
      <NotesCard place={{ client: platform, orgId, slug }} connection={connection} Frame={NotesFrame} />
      {connection.budget && <CostsCard key={connection.id} connection={connection} />}
      <RecordCard connection={connection} />
      {dialog === 'place' && list.value && <ConnectDialog before={connection} hasApps={isDataApp(connection.system)} mayBePlain={list.value.mayBePlain} onClose={() => setDialog(null)} onConnect={async () => {}} onChange={async (body) => { await save(body); setDialog(null) }} />}
      {dialog === 'delete' && (
        <ConfirmByTyping
          name="data-delete" title={t('web.data.remove.title', { name: shortName(name) })} description={t('web.data.remove.about')} expected={name} typeLabel={t('web.data.remove.type')} confirmLabel={t('web.data.remove.button')} busyLabel={t('web.data.remove.busy')}
          onClose={() => setDialog(null)} describe={dataProblem} onConfirm={async () => { const leadOn = wayFromHere(); await platform.call('data.delete', { params }); leadOn(dataSettingsPath(slug), { isGone: true }) }}
        />
      )}
    </>
  )
}

function NotesFrame({ add, children }: { add: ReactNode; children: ReactNode }) {
  const { t } = useTranslation()
  return <SettingsCard id="data-notes" title={t('web.data.notes.title')} subtitle={t('web.data.notes.about')} icon={NotebookPen} toolbar={add}><div className="flex min-w-0 flex-col gap-3">{children}</div></SettingsCard>
}
