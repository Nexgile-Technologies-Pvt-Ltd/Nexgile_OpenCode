/**
 * `/o/<slug>/settings/previews` (SHW-2, docs/cloud/previews.md): for owners and admins, every address at which an app of a workspace is open to others,
 * with who came and how old it is; ending one, all of one person, or all; and how far people may share, and for how long.
 *
 * They see that an address is there and end it. The app itself opens for those it was shared with only, so the address is text here and not a link.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Share2, ShieldCheck } from 'lucide-react'
import type { OrgPreview, OrgPreviewList, PreviewReach, PreviewRules, PreviewRulesResponse } from '@nexgile/platform-client'
import { formatRelative } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { shortName } from '../../shell/display'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { LoadFailed } from '../components/LoadFailed'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsCard } from '../components/SettingsCard'
import { ListEmpty, ListSearch } from '../components/SettingsList'
import { SettingsLoading } from '../components/SettingsLoading'
import { SettingsGuide } from '../components/SettingsGuide'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'
import { SettingsTable, type SettingsColumn as Column } from '../components/SettingsTable'
import { useLoaded } from '../components/use-loaded'
import { usePagedList } from '../components/use-paged-list'
import { useToldApartInOrg } from '../told-apart-in-org'
import { useSettled } from '../components/use-settled'
import { formatShortDateTime } from '../format'
import { settingsProblem, type SettingsProblem } from '../settings-errors'
import { isSameRules, isStricter, nameOfPreview, openToWords, REACH_KEYS, reachesFor, rulesWithTheirs, visitorWords } from './previews-model'
import { useDrawnEachMinute } from '../../shell/use-now'

type Asked = { one: OrgPreview } | { all: true }
const SEARCH_MS = 300

export default function PreviewsPage() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const [round, setRound] = useState(0)
  return (
    <SettingsColumn>
      <SettingsPageHeading title={t('web.settings.previews.title')}>{t('web.settings.previews.description')} <SettingsGuide guide="show-others" section="show-an-app-that-runs" /></SettingsPageHeading>
      <OpenOnes orgId={org.orgId} orgName={org.name} round={round} />
      <Rules orgId={org.orgId} isPersonal={org.personal} onSaved={() => setRound((n) => n + 1)} />
    </SettingsColumn>
  )
}

function OpenOnes({ orgId, orgName, round }: { orgId: string; orgName: string; round: number }) {
  useDrawnEachMinute()
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const [text, setText] = useState('')
  const search = useSettled(text.trim(), SEARCH_MS)
  const [notice, setNotice] = useState<string | null>(null)
  const [asked, setAsked] = useState<Asked | null>(null)
  const [read, list] = usePagedList<OrgPreview, OrgPreviewList & { items: OrgPreview[] }>(`previews:${orgId}:${search}`, async (cursor) => {
    const page = await platform.call('previews.listAll', { params: { orgId }, query: { ...(search && { search }), ...(cursor && { cursor }) } })
    return { ...page, items: page.previews }
  })
  const items = useToldApartInOrg(orgId, read.items)
  const previews = { ...read, items }
  // New rules end some: the list is read again
  const seen = useRef(round)
  useEffect(() => {
    if (seen.current === round) return
    seen.current = round
    void list.refresh()
  }, [list, round])
  const total = previews.page?.total ?? 0
  const columns = useMemo<Column<OrgPreview>[]>(() => [
    {
      key: 'preview',
      header: t('web.settings.previews.column.preview'),
      className: 'align-top min-w-0',
      cell: (one) => (
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="font-medium wrap-anywhere">{nameOfPreview(one, t)}</span>
          <span className="text-secondary wrap-anywhere">{t('web.settings.previews.madeBy', { name: shortName(one.createdBy?.displayName ?? t('web.settings.previews.unnamed'), 60), workspace: one.workspaceName })}</span>
          <span className="font-mono text-caption text-secondary wrap-anywhere">{one.url}</span>
        </div>
      ),
    },
    { key: 'audience', header: t('web.settings.previews.column.openTo'), className: 'align-top wrap-anywhere', wideOnly: true, cell: (one) => openToWords(one, orgName, t) },
    { key: 'visitors', header: t('web.settings.previews.column.openedBy'), className: 'align-top wrap-anywhere', cell: (one) => visitorWords(one, locale, t) },
    {
      key: 'age',
      header: t('web.settings.previews.column.age'),
      className: 'align-top',
      cell: (one) => (
        <div className="flex flex-col gap-0.5">
          <time dateTime={one.createdAt} title={formatShortDateTime(one.createdAt, locale) ?? undefined}>{formatRelative(one.createdAt, undefined, { locale })}</time>
          <span className="text-secondary">{t('web.settings.previews.until', { until: formatShortDateTime(one.expiresAt, locale) ?? '' })}</span>
        </div>
      ),
    },
    {
      key: 'end',
      header: <span className="sr-only">{t('web.settings.previews.column.end')}</span>,
      className: 'align-top text-end',
      cell: (one) => <SecondaryButton aria-label={t('web.settings.previews.endOf', { name: nameOfPreview(one, t) })} onClick={() => setAsked({ one })} data-preview-end={one.name}>{t('web.settings.previews.end')}</SecondaryButton>,
    },
  ], [locale, orgName, t])
  const isEmpty = previews.status === 'ready' && previews.items.length === 0
  return (
    <SettingsCard
      id="settings-previews"
      icon={Share2}
      title={t('web.settings.previews.list')}
      subtitle={previews.status === 'ready' && total > 0 ? t(search ? 'web.settings.previews.found' : 'web.settings.previews.count', { count: total }) : t('web.settings.previews.listHint')}
      toolbar={isEmpty && text === '' ? undefined : (
        <div className="flex flex-wrap items-center gap-2">
          <ListSearch label={t('web.settings.previews.search')} value={text} onChange={setText} />
          {!search && total > 0 && <SecondaryButton onClick={() => setAsked({ all: true })} data-previews-end-all="">{t('web.settings.previews.endAll')}</SecondaryButton>}
        </div>
      )}
    >
      {notice && <Notice tone="info">{notice}</Notice>}
      <SettingsTable
        name="previews"
        caption={t('web.settings.previews.caption')}
        columns={columns}
        snapshot={previews}
        rowKey={(one: OrgPreview) => one.id}
        rowLabel={(one) => nameOfPreview(one, t)}
        emptyText={search ? t('web.settings.table.noMatch') : <ListEmpty icon={Share2} title={t('web.settings.previews.empty')}>{t('web.settings.previews.emptyHint')}</ListEmpty>}
        onLoadMore={() => void list.loadMore()}
        onRetry={() => void (previews.status === 'error' ? list.load() : list.loadMore())}
      />
      {asked && (
        <EndDialog
          orgId={orgId}
          asked={asked}
          onClose={() => setAsked(null)}
          onEnded={(ended) => {
            setAsked(null)
            setNotice(t('web.settings.previews.ended', { count: ended }))
            void list.refresh()
          }}
        />
      )}
    </SettingsCard>
  )
}

function EndDialog({ orgId, asked, onClose, onEnded }: { orgId: string; asked: Asked; onClose(): void; onEnded(ended: number): void }) {
  const { t } = useTranslation()
  const id = useId()
  const one = 'one' in asked ? asked.one : null
  const [isWhole, setWhole] = useState(false)
  const maker = one?.createdBy ?? null
  const name = shortName(maker?.displayName ?? t('web.settings.previews.unnamed'), 60)
  return (
    <ConfirmDialog
      name="end-previews"
      danger
      title={one ? t('web.settings.previews.endTitle', { name: nameOfPreview(one, t) }) : t('web.settings.previews.endAllTitle')}
      description={<p>{t(one ? 'web.settings.previews.endText' : 'web.settings.previews.endAllText')}</p>}
      confirmLabel={t(one ? 'web.settings.previews.end' : 'web.settings.previews.endAll')}
      busyLabel={t('web.settings.previews.ending')}
      onClose={onClose}
      onConfirm={async () => {
        const { ended } = await platform.call('previews.endMany', { params: { orgId }, body: !one ? { all: true } : isWhole && maker ? { createdBy: maker.userId } : { ids: [one.id] } })
        onEnded(ended)
      }}
    >
      {one && maker && (
        <fieldset className="flex min-w-0 flex-col gap-1 text-label-sm">
          <legend className="sr-only">{t('web.settings.previews.endWhich')}</legend>
          {[false, true].map((whole) => (
            <label key={String(whole)} className="flex min-h-9 cursor-pointer items-center gap-2 max-sm:min-h-11">
              <input type="radio" name={id} checked={isWhole === whole} onChange={() => setWhole(whole)} className="size-4 shrink-0" data-end-which={whole ? 'person' : 'one'} />
              <span className="min-w-0 wrap-anywhere">{whole ? t('web.settings.previews.endOfPerson', { name }) : t('web.settings.previews.endOne')}</span>
            </label>
          ))}
        </fieldset>
      )}
    </ConfirmDialog>
  )
}

function Rules({ orgId, isPersonal, onSaved }: { orgId: string; isPersonal: boolean; onSaved(): void }) {
  const { state, reload, set } = useLoaded<PreviewRulesResponse>(`preview-rules:${orgId}`, () => platform.call('previews.rules', { params: { orgId } }))
  const [said, setSaid] = useState<string | null>(null)
  if (state.status === 'loading') return <SettingsLoading />
  if (state.status === 'error') return <LoadFailed error={state.error} onRetry={reload} />
  return (
    <RulesForm
      key={state.data.revision}
      orgId={orgId}
      isPersonal={isPersonal}
      saved={state.data}
      said={said}
      onEdited={() => setSaid(null)}
      onSaved={(data, sentence) => { set(data); setSaid(sentence); onSaved() }}
    />
  )
}

const SELECT = 'h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-3 text-label-sm sm:max-w-80 max-sm:h-11'

function RulesForm({ orgId, isPersonal, saved, said, onEdited, onSaved }: { orgId: string; isPersonal: boolean; saved: PreviewRulesResponse; said: string | null; onEdited(): void; onSaved(data: PreviewRulesResponse, sentence: string): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const [rules, setRules] = useState<PreviewRules>(saved.rules)
  const [isBusy, setBusy] = useState(false)
  const [isAsked, setAsked] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  /** What is saved: when somebody else saved others meanwhile, theirs. */
  const [base, setBase] = useState(saved)
  const isChanged = !isSameRules(rules, base.rules)

  const save = async () => {
    try {
      const next = await platform.call('previews.saveRules', { params: { orgId }, body: { ...rules, revision: base.revision } })
      onSaved(next, next.ended > 0 ? t('web.settings.previews.savedEnded', { count: next.ended }) : t('web.settings.previews.saved'))
    } catch (error) {
      if ((error as { details?: { reason?: unknown } } | null)?.details?.reason === 'changed_meanwhile') {
        const theirs = await platform.call('previews.rules', { params: { orgId } })
        const both = rulesWithTheirs(base.rules, rules, theirs.rules)
        // They chose the same
        if (isSameRules(both, theirs.rules)) return onSaved(theirs, t('web.settings.previews.saved'))
        setRules(both)
        setBase(theirs)
        setAsked(false)
        setProblem({ key: 'web.settings.previews.changedMeanwhile' })
        return
      }
      throw error
    }
  }
  const submit = async () => {
    if (isBusy || !isChanged) return
    // What goes further ends with it, at once
    if (isStricter(base.rules, rules)) return setAsked(true)
    setBusy(true)
    setProblem(null)
    try {
      await save()
    } catch (error) {
      setProblem(settingsProblem(error))
    } finally {
      setBusy(false)
    }
  }
  const change = (part: Partial<PreviewRules>) => {
    onEdited()
    setProblem(null)
    setRules((was) => ({ ...was, ...part }))
  }
  const reach = (who: 'owners' | 'editors') => (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={`${id}-${who}`} className="text-label-sm font-medium">{t(who === 'owners' ? 'web.settings.previews.rules.owners' : 'web.settings.previews.rules.editors')}</label>
      <select id={`${id}-${who}`} value={rules[who]} disabled={isBusy} onChange={(event) => change({ [who]: event.target.value as PreviewReach })} className={SELECT} data-preview-rule={who}>
        {reachesFor(isPersonal, rules[who]).map((one) => <option key={one} value={one}>{t(REACH_KEYS[one], { org: org.name })}</option>)}
      </select>
    </div>
  )
  return (
    <form noValidate onSubmit={(event) => { event.preventDefault(); void submit() }} data-preview-rules={saved.revision}>
      <SettingsCard id="settings-preview-rules" icon={ShieldCheck} title={t('web.settings.previews.rules.title')} subtitle={t('web.settings.previews.rules.hint')}>
        {reach('owners')}
        {!isPersonal && reach('editors')}
        {(rules.owners === 'public' || rules.editors === 'public') && <Notice tone="info">{t('web.settings.previews.rules.publicHint')}</Notice>}
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-days`} className="text-label-sm font-medium">{t('web.settings.previews.rules.days')}</label>
          <select id={`${id}-days`} value={rules.days} disabled={isBusy} onChange={(event) => change({ days: Number(event.target.value) })} className={SELECT} data-preview-rule="days">
            {Array.from({ length: saved.mostDays }, (_, i) => i + 1).map((days) => <option key={days} value={days}>{t('cloud.share.daysLong', { count: days })}</option>)}
          </select>
        </div>
        <ProblemNotice problem={problem} />
        <div className="flex flex-wrap items-center gap-3">
          <PrimaryButton type="submit" disabled={isBusy || !isChanged}>{t('web.settings.previews.save')}</PrimaryButton>
          <span role="status" data-press-result="" data-preview-rules-said className="text-label-sm text-secondary">{said ?? ''}</span>
        </div>
      </SettingsCard>
      {isAsked && (
        <ConfirmDialog
          name="preview-rules"
          title={t('web.settings.previews.strictTitle')}
          description={<p>{t('web.settings.previews.strictText')}</p>}
          confirmLabel={t('web.settings.previews.save')}
          busyLabel={t('web.settings.previews.saving')}
          onClose={() => setAsked(false)}
          onConfirm={save}
        />
      )}
    </form>
  )
}
