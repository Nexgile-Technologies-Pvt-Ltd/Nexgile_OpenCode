/** One table of the library beside the list (FLW-4): what it says, what is new in it, who approves it, the projects that have it, and its versions. */
import { useCallback, useId, useRef, useState, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioDecisionTable, StudioDecisionTableAt, StudioDecisionTableInfo, StudioDecisionTableUse, StudioDecisionTableVersion } from '@nexgile/platform-client'
import { useMoreLines } from '@nexgile/ui/page-search'
import { formatDateTime, formatNumber } from '../../format'
import { DangerButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Problem, Reading, SaidHere } from '../changes/parts'
import { useRead } from '../changes/use-read'
import { useFirstNew } from '../first-new'
import type { StudioClient } from '../home-store'
import { CARD, SECTION_TITLE } from '../layout'
import { usePress } from '../meanwhile'
import { MoreNotSeen, notSeen } from '../not-seen'
import { studioProjectPath } from '../paths'
import { Badge, VersionBadge } from '../skills/parts'
import { untilGone } from '../studio-errors'
import { Decide } from './Decide'
import { Differences } from './Differences'
import { libraryProblem, ownerWords, ruleOf } from './library-words'
import { OwnerDialog } from './OwnerDialog'
import { Part, Refused } from './parts'
import { Rows } from './Rows'
import { TakeDialog } from './TakeDialog'

export interface TableViewProps {
  client: StudioClient
  tableId: string
  /** What the list says about it now. Another word there reads it again. */
  stamp: string
  /** Null: the one that waits, or else the newest one that is approved. */
  version: number | null
  pathOf(version: number | null): string
  heading: Ref<HTMLHeadingElement>
  onChanged(): void
  onGone(): void
}

const counted = (count: number) => ({ count, number: formatNumber(count) })
/** Lines of a long list that are drawn at once. */
const LINES = 50

/** The version to compare a version with: the newest approved one before it, else the one before it. */
export function versionBefore(versions: readonly StudioDecisionTableVersion[], number: number): StudioDecisionTableVersion | null {
  const older = versions.filter(({ version }) => version < number)
  return older.find(({ state }) => state === 'open') ?? older[0] ?? null
}

function News({ client, tableId, before, shown }: { client: StudioClient; tableId: string; before: StudioDecisionTableVersion; shown: StudioDecisionTableAt }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const version = before.version
  const { value, error, reading, again } = useRead(useCallback((signal: AbortSignal) => client.call('studio.decisionTables.version', { params: { orgId, tableId, version } }, { signal }), [client, orgId, tableId, version]))
  return (
    <Part name="news" title={t('studio.tableLibrary.news', { version: formatNumber(version) })}>
      {error !== null ? <Problem error={error} reading={reading} onRetry={again} /> : value ? <Differences before={ruleOf(value.rule)} after={ruleOf(shown.rule)} /> : <Reading text={t('studio.tableLibrary.effect.reading')} />}
    </Part>
  )
}

function Uses({ client, table, uses, unseen, mayTake, onTaken }: { client: StudioClient; table: StudioDecisionTableInfo; uses: readonly StudioDecisionTableUse[]; unseen: number; mayTake: boolean; onTaken(use: StudioDecisionTableUse, version: number): void }) {
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  const [open, setOpen] = useState<StudioDecisionTableUse | null>(null)
  const [most, setMost] = useMoreLines(LINES)
  const [list, goOn] = useFirstNew<HTMLUListElement>()
  const hidden = uses.length - most
  return (
    <Part name="uses" title={t('studio.tableLibrary.uses.title')}>
      {(uses.length > 0 || unseen === 0) && <p className="text-label-sm text-secondary">{t(uses.length === 0 ? (table.version === null ? 'studio.tableLibrary.uses.notYet' : 'studio.tableLibrary.uses.none') : 'studio.tableLibrary.uses.about')}</p>}
      {uses.length > 0 && (
        <ul ref={list} role="list" className="flex max-h-96 min-w-0 flex-col divide-y divide-border overflow-y-auto" data-library-uses={uses.length}>
          {uses.slice(0, most).map((use) => {
            const isOlder = table.version !== null && use.version < table.version
            return (
              <li key={use.project.id} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2" data-library-use={use.project.id} data-library-has={use.version}>
                <ShellLink href={studioProjectPath(slug, use.project.id, 'tables', { rule: table.name })} dir="auto" className={`${LINK} inline-flex min-h-6 min-w-0 flex-1 basis-40 items-center wrap-anywhere`}>{written(use.project.title)}</ShellLink>
                <Badge look={isOlder ? 'old' : 'good'}>{t(isOlder ? 'studio.tableLibrary.uses.older' : 'studio.tableLibrary.uses.version', { version: formatNumber(use.version) })}</Badge>
                {isOlder && <SecondaryButton onClick={() => setOpen(use)} aria-label={t('studio.tableLibrary.uses.differenceOf', { project: written(use.project.title) })} data-library-look={use.project.id}>{t('studio.tableLibrary.panel.difference')}</SecondaryButton>}
              </li>
            )
          })}
        </ul>
      )}
      {hidden > 0 && <button type="button" onClick={goOn(() => setMost(most + LINES))} className={`${LINK} min-h-8 self-start px-1`} data-library-more-uses="">{t('studio.asFile.more', counted(hidden))}</button>}
      <MoreNotSeen unseen={unseen} seen={uses.length} />
      {open && <TakeDialog client={client} project={open.project} table={table} mayTake={mayTake} onClose={() => setOpen(null)} onTaken={(version) => { setOpen(null); onTaken(open, version) }} />}
    </Part>
  )
}

function Versions({ versions, newest, shown, pathOf }: { versions: readonly StudioDecisionTableVersion[]; newest: number | null; shown: number; pathOf: TableViewProps['pathOf'] }) {
  const { t } = useTranslation()
  return (
    <Part name="versions" title={t('studio.tableLibrary.versions')}>
      <ul role="list" className="flex max-h-[32rem] min-w-0 flex-col divide-y divide-border overflow-y-auto" data-library-versions={versions.length}>
        {versions.map((one) => {
          const { version, note, writtenBy, writtenAt, reason } = one
          return (
            <li key={version} className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-1 py-2.5" data-library-at={version}>
              <div className="flex min-w-0 flex-1 basis-60 flex-col items-start gap-1">
                <VersionBadge of={one} newest={newest} />
                <p className="text-label-sm text-secondary wrap-anywhere">{t('studio.skills.version.by', { name: writtenBy?.name || t('studio.changes.maker.nobody'), time: formatDateTime(writtenAt) })}</p>
                {note !== '' && <p dir="auto" className="text-label-sm wrap-anywhere">{written(note)}</p>}
                {reason !== '' && <blockquote dir="auto" className="border-s-2 border-border ps-3 text-label-sm wrap-anywhere">{written(reason)}</blockquote>}
              </div>
              {version === shown ? <span className="text-label-sm text-secondary">{t('studio.skills.version.isShown')}</span> : <ShellLink href={pathOf(version)} className={`${LINK} inline-flex min-h-8 items-center`} aria-label={t('studio.texts.showOf', { version: formatNumber(version) })} data-library-show={version}>{t('studio.texts.show')}</ShellLink>}
            </li>
          )
        })}
      </ul>
    </Part>
  )
}

export function TableView({ client, tableId, stamp, version, pathOf, heading, onChanged, onGone }: TableViewProps) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const read = useCallback(async (signal: AbortSignal): Promise<StudioDecisionTable> => {
    const table = await client.call('studio.decisionTables.get', { params: { orgId, tableId } }, { signal })
    if (version === null || version === table.shown.version) return table
    return { ...table, shown: await client.call('studio.decisionTables.version', { params: { orgId, tableId, version } }, { signal }) }
  }, [client, orgId, tableId, version, stamp]) // eslint-disable-line react-hooks/exhaustive-deps -- the list says that something is different
  const { value, error, reading, again } = useRead(read)
  /** While it is read again, what was there stays. */
  const known = useRef<StudioDecisionTable | null>(null)
  if (value) known.current = value
  const [dialog, setDialog] = useState<'owner' | 'delete' | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const press = usePress(libraryProblem)
  const id = useId()
  const now = value ?? (error === null ? known.current : null)
  if (!now) {
    const isRefusal = error !== null && libraryProblem(t, error).isRefusal === true
    return <section className={CARD} aria-label={t('studio.tableLibrary.title')} data-library-table={tableId}>{error === null ? <Reading text={t('studio.tableLibrary.loadingOne')} /> : isRefusal ? <Refused error={error} /> : <Problem error={error} reading={reading} onRetry={again} />}</section>
  }
  const renew = (words: string | null) => {
    setSaid(words)
    again()
    onChanged()
  }
  const { table, shown, versions, uses, unseen, mayChange } = now
  /** Projects that go on with their copy when it is deleted. */
  const having = table.projects + unseen
  const rule = ruleOf(shown.rule)
  const before = versionBefore(versions, shown.version)
  return (
    <div className="flex min-w-0 flex-col gap-4" data-library-table={tableId} data-ready={value ? '' : undefined}>
      <section aria-labelledby={id} className={CARD}>
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <h2 id={id} ref={heading} tabIndex={-1} dir="auto" className={`${SECTION_TITLE} min-w-0 flex-1 basis-48`}>{written(rule.title)}</h2>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <VersionBadge of={shown} newest={table.version} />
            {mayChange && <SecondaryButton onClick={() => setDialog('owner')} data-library-owner="">{t('studio.tableLibrary.owner.change')}</SecondaryButton>}
          </div>
        </div>
        {rule.description && <p dir="auto" className="text-label whitespace-pre-line wrap-anywhere">{written(rule.description)}</p>}
        <p className="text-label-sm text-secondary wrap-anywhere" data-library-about="">{t('studio.tableLibrary.about', { name: table.name, owner: ownerWords(t, table) })}</p>
        {table.version !== null && shown.version !== table.version && <p className="text-label-sm" data-library-other-version="">{t(shown.state === 'waits' ? 'studio.skills.version.projectsHave' : 'studio.skills.version.notNewest', { version: formatNumber(table.version) })}</p>}
        <SaidHere isResult>{said !== null && <p className="text-label-sm font-medium" data-library-said="">{said}</p>}</SaidHere>
        <Rows rule={rule} />
      </section>
      {before && <News key={`${before.version} ${shown.version}`} client={client} tableId={tableId} before={before} shown={shown} />}
      <Decide
        key={`decide ${shown.version}`} client={client} tableId={tableId} shown={shown}
        onDecided={(next) => renew(next === null ? null : t(next.versions.find((one) => one.version === shown.version)?.state === 'refused' ? 'studio.tableLibrary.decide.wasRefused' : 'studio.tableLibrary.decide.wasApproved', { version: formatNumber(shown.version) }))}
      />
      <Uses client={client} table={table} uses={uses} unseen={unseen} mayTake={mayChange} onTaken={({ project }, number) => renew(t('studio.tableLibrary.uses.taken', { version: formatNumber(number), project: written(project.title) }))} />
      <Versions versions={versions} newest={table.version} shown={shown.version} pathOf={pathOf} />
      {mayChange && <DangerButton onClick={() => setDialog('delete')} className="self-start" data-library-delete="">{t('studio.tableLibrary.remove.open')}</DangerButton>}
      {dialog === 'owner' && <OwnerDialog client={client} table={table} onClose={() => setDialog(null)} onDone={() => { setDialog(null); renew(t('studio.tableLibrary.owner.done')) }} />}
      {dialog === 'delete' && (
        <ConfirmDialog
          name="delete-table" title={t('studio.tableLibrary.remove.title', { name: written(table.title) })} description={<p>{having === 0 ? t('studio.tableLibrary.remove.text') : `${t('studio.tableLibrary.remove.used', counted(having))} ${notSeen(t, unseen, having)}`}</p>}
          confirmLabel={t('studio.tableLibrary.remove.button')} busyLabel={t('studio.texts.removing')} danger describe={(caught) => libraryProblem(t, caught)} onClose={() => setDialog(null)}
          onConfirm={() => press().watch((async () => {
            await untilGone(client.call('studio.decisionTables.delete', { params: { orgId, tableId } }))
            setDialog(null)
            onGone()
          })())}
        />
      )}
    </div>
  )
}
