/**
 * "Papers for an IRAP assessment", `?view=papers` (GRD-3, docs/agents/papers-for-an-assessor.md): what an assessor asks for and every control of the standard,
 * each with how it stands and the files that show it, and all of it as one archive.
 */
import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Download } from 'lucide-react'
import type { WrittenRules } from '@nexgile/agent-spec/content-rules'
import type { PlatformClient, RulePapersSet, StudioRulePaper, StudioRulePapers } from '@nexgile/platform-client'
import { browserTimeZone, formatBytes, formatNumber } from '../../../format'
import { LoadingRows } from '../../../shell/LoadingState'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../../pages/page-parts'
import { saveBlobAs } from '../../../settings/audit-export'
import { fileNameOf } from '../../../specs/demands/model'
import { spreadsheetQuery } from '../../../specs/spreadsheet'
import { Problem, SaidHere } from '../../changes/parts'
import { useChoiceInAddress, useFindInAddress } from '../../find-in-address'
import { CARD } from '../../layout'
import { useStep } from '../../release/parts'
import { useKept } from '../../tests/use-kept'
import { Segments } from '../../judges/parts'
import { pointsKept } from '../laws'
import { Card, Choice, Refused } from '../parts'
import type { SetsSeen } from '../use-sets'
import { DeleteDialog, FileRows, PointsDialog } from './FileRows'
import { FilesDialog } from './FilesDialog'
import { LineRow } from './LineRow'
import { type Filter, FILTERS, isShown, type Line, papersLines, PARTS, partOf } from './model'
import { StateDialog } from './StateDialog'
import { papersProblem } from './words'

export interface PapersClient extends Pick<PlatformClient, 'call' | 'download'> {}
interface PapersPageProps {
  client: PapersClient
  orgId: string
  slug: string
  set: RulePapersSet
  /** Of the version that is signed. */
  rules: WrittenRules
  sets: SetsSeen
  /** The person may read the audit log, and so the papers. */
  mayRead: boolean
}

export function PapersPage({ mayRead, ...props }: PapersPageProps) {
  const { t } = useTranslation()
  return mayRead ? <Papers {...props} /> : <Notice tone="info"><span data-papers-not-yours="">{t('studio.contentRules.papers.notYours')}</span></Notice>
}

function Papers({ client, orgId, slug, set, rules, sets }: Omit<PapersPageProps, 'mayRead'>) {
  const { t } = useTranslation()
  const read = useCallback((signal: AbortSignal) => client.call('studio.rulePapers.page', { params: { orgId, set } }, { signal }), [client, orgId, set])
  const { value: papers, error, again } = useKept(read)
  const [said, setSaid] = useState<string | null>(null)
  if (!papers) return error === null ? <LoadingRows label={t('studio.contentRules.reading')} /> : <Problem error={error} onRetry={again} />
  return (
    <div className="flex min-w-0 flex-col gap-4" data-papers={set} data-files={papers.files.length} data-states={papers.states.length} data-seen={sets.seen ? '' : undefined}>
      <SaidHere>{said && <p className="rounded-md bg-fill-selected px-3 py-2 text-label-sm wrap-anywhere" data-papers-said="">{said}</p>}</SaidHere>
      {error !== null && <Problem error={error} onRetry={again} />}
      {sets.error !== null && <Problem error={sets.error} onRetry={sets.again} />}
      <Shown client={client} orgId={orgId} slug={slug} set={set} rules={rules} sets={sets} papers={papers} onSaid={setSaid} onChanged={(words) => { setSaid(words); again() }} onMoved={again} />
    </div>
  )
}

const TABS = ['points', 'controls', 'files'] as const
type Tab = (typeof TABS)[number]

export interface Steps {
  client: PapersClient
  orgId: string
  slug: string
  set: RulePapersSet
  papers: StudioRulePapers
  /** Something is as the person wanted it: these words say what. */
  onChanged(words: string | null): void
  /** Somebody else was faster, so the page is read again. */
  onMoved(): void
  /** Asks for a dialog about a line or a file. */
  onOpen(what: Asked): void
}
type ShownProps = Omit<Steps, 'onOpen'> & { rules: WrittenRules; sets: SetsSeen; onSaid(words: string | null): void }

/** What a dialog is about. It stands beside the list: a line can go out of the list while somebody writes about it. */
export type Asked = { what: 'state' | 'files'; line: Line } | { what: 'points' | 'delete'; file: StudioRulePaper }

function Shown({ rules, sets, onSaid, ...of }: ShownProps) {
  const { t } = useTranslation()
  const { papers, set } = of
  const [asked, setAsked] = useState<Asked | null>(null)
  const steps: Steps = { ...of, onOpen: setAsked }
  const [tab, setTab] = useChoiceInAddress<Tab>('tab', TABS, 'points')
  const [typed, setTyped] = useFindInAddress('find')
  const [filter, setFilter] = useChoiceInAddress<Filter>('filter', FILTERS, 'all')
  const { points, controls } = useMemo(() => papersLines(t, set, rules, sets, papers), [t, set, rules, sets, papers])
  const lines = tab === 'controls' ? controls : points
  const found = useMemo(() => lines.filter((line) => isShown(line, set, filter, typed)), [lines, set, filter, typed])
  const words = (key: Tab, count: number) => t(`studio.contentRules.papers.tab.${key}`, { number: formatNumber(count) })
  const all = [...points, ...controls]
  return (
    <>
      <InShort {...steps} points={points} controls={controls} onSaid={onSaid} />
      <section aria-label={t('studio.contentRules.papers.title')} className={CARD} data-papers-tab={tab}>
        <Segments<Tab>
          name="papers-tab" label={t('studio.contentRules.papers.tabs')} value={tab} onChange={(next) => { setTab(next); setFilter('all') }}
          options={[['points', words('points', points.length)], ['controls', words('controls', controls.length)], ['files', words('files', papers.files.length)]]}
        />
        <div className="flex min-w-0 flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1 basis-64"><TextField id="papers-find" type="search" label={t('studio.contentRules.papers.find')} value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" /></div>
          {tab !== 'files' && (
            <Choice<Filter> name="papers-filter" label={t('studio.contentRules.papers.filter')} value={filter} options={FILTERS.map((one) => [one, t(`studio.contentRules.papers.filter.${one}`)] as const)} onChange={setFilter} className="w-52 max-sm:w-full" />
          )}
        </div>
        {tab === 'files' ? <FileRows {...steps} typed={typed} onAll={() => setTyped('')} /> : (
          <div className="flex min-w-0 flex-col gap-4" data-papers-lines={found.length}>
            {found.length === 0 && <NothingFound onAll={() => { setTyped(''); setFilter('all') }} />}
            {tab === 'controls' ? <Rows lines={found} steps={steps} /> : PARTS.map((part) => {
              const own = found.filter(({ id }) => partOf(id) === part)
              return own.length > 0 && (
                <div key={part} className="flex min-w-0 flex-col gap-1" data-papers-part={part}>
                  <h3 className="text-label font-semibold">{t(`studio.contentRules.papers.part.${part}`)}</h3>
                  <Rows lines={own} steps={steps} />
                </div>
              )
            })}
          </div>
        )}
      </section>
      {asked && <Dialog asked={asked} lines={all} {...steps} onClose={() => setAsked(null)} />}
    </>
  )
}

/** With the line and the file as they are now, or as they were when they are gone. */
function Dialog({ asked, lines, ...of }: Steps & { asked: Asked; lines: readonly Line[]; onClose(): void }) {
  if ('line' in asked) {
    const line = lines.find(({ key }) => key === asked.line.key) ?? asked.line
    return asked.what === 'state' ? <StateDialog line={line} {...of} /> : <FilesDialog line={line} {...of} />
  }
  const file = of.papers.files.find(({ id }) => id === asked.file.id) ?? asked.file
  return asked.what === 'points' ? <PointsDialog file={file} lines={lines} {...of} /> : <DeleteDialog file={file} {...of} />
}

export function NothingFound({ onAll }: { onAll(): void }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col items-start gap-2 text-label-sm" data-papers-nothing="">
      <p>{t('studio.contentRules.papers.nothingFound')}</p>
      <SecondaryButton onClick={onAll}>{t('studio.contentRules.papers.showAll')}</SecondaryButton>
    </div>
  )
}

const Rows = ({ lines, steps }: { lines: readonly Line[]; steps: Steps }) => (
  <ul role="list" className="flex min-w-0 flex-col divide-y divide-border">{lines.map((line) => <LineRow key={line.key} line={line} {...steps} />)}</ul>
)

function InShort({ client, orgId, set, papers, points, controls, onSaid }: Steps & { points: readonly Line[]; controls: readonly Line[]; onSaid(words: string | null): void }) {
  const { t } = useTranslation()
  const { busy, error, run } = useStep(undefined, papersProblem)
  const { kept, all } = pointsKept(points.flatMap(({ now }) => now ?? []))
  const stated = controls.filter(({ said }) => said && said.state !== 'not_assessed').length
  const size = papers.files.reduce((sum, { bytes }) => sum + bytes, 0)
  const save = () => run('save', async () => {
    onSaid(null)
    const res = await client.download('studio.rulePapers.archive', { params: { orgId, set }, query: { timeZone: browserTimeZone() ?? undefined, ...spreadsheetQuery() } })
    saveBlobAs(await res.blob(), fileNameOf(res.headers.get('content-disposition'), `${set}-papers.zip`))
    onSaid(t('studio.contentRules.papers.saved'))
  })
  return (
    <Card
      title={t('studio.contentRules.papers.inShort')} name="papers-in-short"
      aside={(
        <PrimaryButton onClick={() => void save()} disabled={busy !== null} data-papers-save="">
          <span className="inline-flex items-center gap-1.5"><Download aria-hidden="true" className="size-4" />{t(busy ? 'studio.contentRules.papers.saving' : 'studio.contentRules.papers.save')}</span>
        </PrimaryButton>
      )}
    >
      <ul role="list" className="flex min-w-0 flex-wrap gap-x-6 gap-y-1 text-label-sm tabular-nums">
        <li data-papers-points={kept}>{t('studio.contentRules.papers.inShort.points', { kept: formatNumber(kept), all: formatNumber(all) })}</li>
        <li data-papers-stated={stated}>{t('studio.contentRules.papers.inShort.states', { number: formatNumber(stated), all: formatNumber(controls.length) })}</li>
        <li data-papers-size={size}>{t('studio.contentRules.papers.inShort.files', { count: papers.files.length, number: formatNumber(papers.files.length), size: formatBytes(size) })}</li>
      </ul>
      <p className="text-label-sm text-secondary">{t('studio.contentRules.papers.savedHint')} {t(`studio.contentRules.sets.of.${set}.note`)}</p>
      <p className="text-label-sm font-medium" data-papers-careful="">{t('studio.contentRules.papers.careful')}</p>
      <Refused error={error} problemOf={papersProblem} stays />
    </Card>
  )
}

