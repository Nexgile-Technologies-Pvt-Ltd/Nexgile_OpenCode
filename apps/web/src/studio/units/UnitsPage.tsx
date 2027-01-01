/**
 * `/o/:orgSlug/studio/units/:unitId?` (ORG-3, docs/agents/units.md): the units of the organisation as a tree, and beside it the chosen one with its
 * numbers, what it may decide itself, and who looks after it. Without a unit in the address it is the whole organisation.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Building2, Plus } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { memberAllows, STUDIO_UNIT_LIMITS as L, studioUnitRuns, type StudioUnitList } from '@nexgile/platform-client'
import { HEADER_ACTION, PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { Notice, PrimaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { FeatureDisabledPage } from '../../shell/FlagGate'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { useWayFromHere } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { ACCESS_FLAG } from '../access/access-words'
import { LINK, Problem, SaidHere } from '../changes/parts'
import { useReadAgain } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { CARD, PAGE_STACK, SECTION_TITLE, STUDIO_PAGE } from '../layout'
import { studioPath, studioUnitsPath } from '../paths'
import { studioProblem } from '../studio-errors'
import { LimitsCard } from './LimitsCard'
import { RulesCard } from './RulesCard'
import { askList, askPlace, useStore } from './store'
import { Tree } from './Tree'
import { CloseUnitDialog, MoveUnitDialog, NewUnitDialog, RenameUnitDialog } from './unit-dialogs'
import { UnitCard } from './UnitCard'
import { UnitPeopleCard } from './UnitPeople'
import { runsAbove, type UnitId } from './unit-words'
import { useEntryTitle } from '../project/title'

const REFRESH_MS = 15_000

interface PaneProps {
  client: StudioClient
  orgId: string
  orgName: string
  orgSlug: string
  list: StudioUnitList
  unitId: UnitId
  /** Whether the person writes the rules of something, and looks after people: their role allows it at all. */
  roleMay: boolean
  /** The tree can be another one now. */
  onChanged(): void
  /** `about`: the place that is open then, when it is another one. */
  onSaid(words: string, about?: UnitId): void
}

function Pane({ client, orgId, orgName, orgSlug, list, unitId, roleMay, onChanged, onSaid }: PaneProps) {
  const { t } = useTranslation()
  const ask = useCallback(() => askPlace(client, orgId, unitId), [client, orgId, unitId])
  const [{ value, error, reading }, store] = useStore(ask)
  const again = useReadAgain(store.read, error)
  const [dialog, setDialog] = useState<'rename' | 'move' | 'close' | null>(null)
  usePeriodicRefresh(() => { if (dialog === null) void store.read() }, REFRESH_MS)
  const changed = useCallback(() => { void store.read(); onChanged() }, [store, onChanged])
  const isGone = error !== null && studioProblem(error).key === 'studio.errors.gone'
  if (isGone) {
    return (
      <section className={CARD} data-unit-gone="">
        <h2 className={SECTION_TITLE}>{t('studio.unit.gone.title')}</h2>
        <p className="text-label">{t('studio.unit.gone.text')}</p>
        <ShellLink href={studioUnitsPath(orgSlug)} className={LINK}>{t('studio.unit.gone.back')}</ShellLink>
      </section>
    )
  }
  const detail = value?.detail ?? null
  const unit = detail?.unit ?? null
  const mayRename = roleMay && unit !== null && unit.runs === 'all'
  const dialogProps = unit && { client, orgId, orgName, list, unit, onClose: () => setDialog(null), onRefused: changed }
  const done = (words: string) => { setDialog(null); onSaid(words); changed() }
  return (
    <div className={`${PAGE_STACK} wrap-anywhere`} data-unit-pane={unitId ?? 'company'} data-ready={value ? '' : undefined}>
      {error !== null && <Problem error={error} reading={reading} onRetry={again} />}
      {!value && error === null && <LoadingRows label={t('studio.unit.reading')} />}
      {value && (
        <>
          <UnitCard
            place={value} orgName={orgName} orgSlug={orgSlug} units={list.units.length} mayRename={mayRename} mayMove={mayRename && runsAbove(list, unit)}
            onRename={() => setDialog('rename')} onMove={() => setDialog('move')} onClose={() => setDialog('close')}
          />
          <RulesCard
            client={client} orgId={orgId} orgName={orgName} rules={roleMay ? value.rules : { ...value.rules, writes: null }} isAtTop={unit !== null && unit.parentId === null} onRefused={changed}
            onChanged={(rules) => void store.act(async () => ({ ...value, rules }))}
          />
          <LimitsCard client={client} orgId={orgId} orgName={orgName} rules={roleMay ? value.rules : { ...value.rules, writes: null }} onRefused={changed} onChanged={(rules) => void store.act(async () => ({ ...value, rules }))} />
          {detail && (['administrators', 'others'] as const).map((which) => (
            <UnitPeopleCard key={which} which={which} client={client} orgId={orgId} orgName={orgName} orgSlug={orgSlug} detail={detail} mayChange={roleMay && studioUnitRuns(detail.unit.runs, 'people')} onChanged={changed} />
          ))}
        </>
      )}
      {dialog === 'rename' && dialogProps && <RenameUnitDialog {...dialogProps} onDone={() => done(t('studio.unit.said.renamed'))} />}
      {dialog === 'move' && dialogProps && <MoveUnitDialog {...dialogProps} onDone={() => done(t('studio.unit.said.moved', { name: written(dialogProps.unit.name) }))} />}
      {dialog === 'close' && dialogProps && (
        <CloseUnitDialog
          {...dialogProps}
          onDone={(go) => {
            setDialog(null)
            onSaid(t('studio.unit.said.closed', { name: written(dialogProps.unit.name) }), dialogProps.unit.parentId)
            go(studioUnitsPath(orgSlug, dialogProps.unit.parentId), { replace: true })
            onChanged()
          }}
        />
      )}
    </div>
  )
}

export function OpenUnits({ client, unitId }: { client: StudioClient; unitId: UnitId }) {
  const leadOn = useWayFromHere()
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const heading = usePageHeadingFocus()
  const ask = useCallback(() => askList(client, org.orgId), [client, org.orgId])
  const [{ value: list, error, reading }, store] = useStore(ask)
  useEntryTitle(unitId && list?.units.find(({ id }) => id === unitId)?.name, t('studio.unit.title'))
  const [isMaking, setIsMaking] = useState(false)
  const [said, setSaid] = useState('')
  const pane = useRef<HTMLDivElement>(null)
  usePeriodicRefresh(() => { if (!isMaking) void store.read() }, REFRESH_MS)
  // What was said about one unit says nothing about the next one that is opened
  const at = useRef(unitId)
  const saidAt = useRef<UnitId>(null)
  useEffect(() => {
    if (at.current === unitId) return
    at.current = unitId
    if (saidAt.current !== unitId) setSaid('')
  }, [unitId])
  const say = useCallback((words: string, about: UnitId) => { saidAt.current = about; setSaid(words) }, [])
  const read = useReadAgain(store.read, error)

  if (error !== null && studioProblem(error).switchedOff) return <FeatureDisabledPage flag={ACCESS_FLAG} />
  const roleMay = !org.personal && memberAllows(org, 'studio.unit.manage')
  const mayMake = list !== null && roleMay && (list.runsAll || list.units.some(({ runs }) => runs === 'all')) && list.units.length < list.limit
  const isEmpty = list !== null && list.units.length === 0
  return (
    <div className={STUDIO_PAGE} data-studio-units={list?.units.length} data-ready={list || org.personal ? '' : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={studioPath(org.slug)} className={PROJECT_BACK}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.project.back')}</ShellLink>
        <div className="flex w-full min-w-0 flex-col gap-3 lg:flex-row lg:items-center lg:justify-between lg:gap-6">
          <div className="flex min-w-0 max-w-5xl flex-1 flex-col gap-1">
            <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.unit.title')}</h1>
            {!org.personal && <p className={PAGE_DESCRIPTION}>{t(list && !list.runsAll ? 'studio.unit.introOfSome' : 'studio.unit.intro')}</p>}
          </div>
          {mayMake && !isEmpty && <PrimaryButton onClick={() => setIsMaking(true)} className={`${HEADER_ACTION} self-start`} data-unit-new=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('studio.unit.new.button')}</PrimaryButton>}
        </div>
      </header>
      {org.personal ? <Notice tone="info">{t('studio.unit.personal')}</Notice> : (
        <>
          {error !== null && <Problem error={error} reading={reading} onRetry={read} />}
          {!list && error === null && <LoadingRows label={t('studio.unit.reading')} />}
          <SaidHere isResult>{said && <p className="text-label-sm" data-unit-said="">{said}</p>}</SaidHere>
          {list && isEmpty && (
            <section aria-labelledby="studio-units-empty" className="flex flex-col items-center gap-3 rounded-2xl border border-border bg-raised px-4 py-6 text-center shadow-lift-1 sm:px-8 sm:py-10" data-units-none="">
              <span className="grid size-12 place-items-center rounded-2xl border border-accent/15 bg-accent-tint text-accent"><Building2 aria-hidden="true" className="size-6" strokeWidth={1.75} /></span>
              <div className="flex max-w-xl flex-col gap-2">
                <h2 id="studio-units-empty" className="text-label-lg font-semibold">{t(list.runsAll ? 'studio.unit.none.title' : 'studio.unit.none.titleOfSome')}</h2>
                <p className="text-label text-muted-foreground">{t(list.runsAll ? 'studio.unit.none.text' : 'studio.unit.none.textOfSome')}</p>
              </div>
              {mayMake && <PrimaryButton onClick={() => setIsMaking(true)} className={HEADER_ACTION} data-unit-new=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('studio.unit.none.make')}</PrimaryButton>}
            </section>
          )}
          {list && !(isEmpty && !list.runsAll && unitId === null) && (
            <div className={isEmpty ? 'min-w-0' : 'grid min-w-0 items-start gap-4 sm:gap-6 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]'}>
              {!isEmpty && <Tree units={list.units} chosen={unitId} orgName={org.name} orgSlug={org.slug} />}
              <div ref={pane} className="min-w-0">
                <Pane key={unitId ?? 'company'} client={client} orgId={org.orgId} orgName={org.name} orgSlug={org.slug} list={list} unitId={unitId} roleMay={roleMay} onChanged={read} onSaid={(words, about = unitId) => say(words, about)} />
              </div>
            </div>
          )}
          {isMaking && list && (
            <NewUnitDialog
              client={client} orgId={org.orgId} orgName={org.name} list={list} at={unitId} onClose={() => setIsMaking(false)}
              onMade={({ unit }) => {
                setIsMaking(false)
                say(t('studio.unit.said.made', { name: written(unit.name) }), unit.id)
                void store.read()
                leadOn(studioUnitsPath(org.slug, unit.id))
              }}
            />
          )}
          {list && list.units.length >= list.limit && roleMay && <p className="text-label-sm text-secondary">{t('studio.unit.refused.units', { max: L.units })}</p>}
        </>
      )}
    </div>
  )
}

/** Another organisation starts anew: nothing of the one before shows. */
export default function UnitsPage({ unitId, client = platform }: { unitId: UnitId; client?: StudioClient }) {
  return <OpenUnits key={useCurrentOrg().orgId} client={client} unitId={unitId} />
}
