/** Every file for the assessor, with its digest and the points that it shows (GRD-3). */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Trash2 } from 'lucide-react'
import type { StudioRulePaper } from '@nexgile/platform-client'
import { formatBytes, formatDate, formatNumber } from '../../../format'
import { SecondaryButton, TextField } from '../../../pages/page-parts'
import { LABEL } from '../../release/parts'
import { untilGone } from '../../studio-errors'
import { firstOf, isFound } from '../laws'
import { ChangeDialog, Refused, SMALL_BUTTON } from '../parts'
import { nameOr } from '../words'
import { useSaveFile } from './FileNames'
import { SHOWN } from './FilesDialog'
import { type Line, pointId } from './model'
import { NothingFound, type Steps } from './PapersPage'
import { papersProblem } from './words'

export function FileRows({ typed, onAll, ...steps }: Steps & { typed: string; onAll(): void }) {
  const { t } = useTranslation()
  const { papers } = steps
  const { busy, error, save } = useSaveFile(steps)
  const [most, setMost] = useState(SHOWN)
  const found = papers.files.filter((file) => isFound(typed, [file.name, file.digest, ...file.points.map(pointId)]))
  if (papers.files.length === 0) return <p className="text-label-sm" data-papers-empty="">{t('studio.contentRules.papers.noFiles')}</p>
  return (
    <div className="flex min-w-0 flex-col gap-3" data-papers-lines={found.length}>
      <Refused error={error} problemOf={papersProblem} />
      {found.length === 0 && <NothingFound onAll={onAll} />}
      <ul role="list" className="flex min-w-0 flex-col divide-y divide-border">
        {found.slice(0, most).map((file) => <FileRow key={file.id} file={file} mayChange={papers.mayChange} onOpen={steps.onOpen} isBusy={busy !== null} onSave={() => save(file)} />)}
      </ul>
      {found.length > most && <SecondaryButton onClick={() => setMost(most + SHOWN)} className="self-start" data-papers-more="">{t('studio.contentRules.papers.more', { number: formatNumber(found.length - most) })}</SecondaryButton>}
    </div>
  )
}

function FileRow({ file, isBusy, mayChange, onSave, onOpen }: Pick<Steps, 'onOpen'> & { file: StudioRulePaper; isBusy: boolean; mayChange: boolean; onSave(): void }) {
  const { t } = useTranslation()
  const { name, bytes, digest, points, addedBy, addedAt } = file
  return (
    <li className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3 text-label-sm" data-papers-file={file.id}>
      <div className="flex min-w-0 flex-1 basis-72 flex-col gap-0.5">
        <p dir="auto" className="font-medium wrap-anywhere">{name}</p>
        <p className="text-secondary wrap-anywhere">{formatBytes(bytes)} · {t('studio.contentRules.papers.addedBy', { name: nameOr(t, addedBy), date: formatDate(addedAt) })}</p>
        <p className="wrap-anywhere" data-file-points={points.length}>{t('studio.contentRules.papers.forPoints', { count: points.length, points: firstOf(t, points.map(pointId), 6) })}</p>
        <p className="font-mono text-secondary break-all" data-file-digest={digest}>{t('studio.contentRules.papers.digest', { digest })}</p>
      </div>
      <div className="flex min-w-0 flex-wrap gap-2">
        <SecondaryButton onClick={onSave} disabled={isBusy} className={SMALL_BUTTON} aria-label={t('studio.contentRules.papers.downloadOf', { name })} data-file-save="">{t('studio.contentRules.papers.download')}</SecondaryButton>
        {mayChange && (
          <>
            <SecondaryButton onClick={() => onOpen({ what: 'points', file })} className={SMALL_BUTTON} aria-label={t('studio.contentRules.papers.choosePointsOf', { name })} data-file-points-open="">{t('studio.contentRules.papers.choosePoints')}</SecondaryButton>
            <SecondaryButton onClick={() => onOpen({ what: 'delete', file })} className={`${SMALL_BUTTON} inline-flex items-center gap-1.5`} aria-label={t('studio.contentRules.papers.deleteOf', { name })} data-file-delete="">
              <Trash2 aria-hidden="true" className="size-4" />{t('studio.contentRules.papers.delete')}
            </SecondaryButton>
          </>
        )}
      </div>
    </li>
  )
}

export function PointsDialog({ file, lines, client, orgId, set, onChanged, onMoved, onClose }: Steps & { file: StudioRulePaper; lines: readonly Line[]; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set(file.points))
  const [typed, setTyped] = useState('')
  const [isTouched, setTouched] = useState(false)
  const found = lines.filter((line) => isFound(typed, [line.id, line.title]))
  const turn = (key: string) => setChosen((was) => { const next = new Set(was); if (!next.delete(key)) next.add(key); return next })
  return (
    <ChangeDialog<string[]>
      name="papers-points" title={t('studio.contentRules.papers.pointsTitle', { name: file.name })} press={t('common.save')} problemOf={papersProblem} onClose={onClose}
      change={() => { setTouched(true); return chosen.size === 0 ? null : [...file.points.filter((key) => chosen.has(key)), ...[...chosen].filter((key) => !file.points.includes(key))] }}
      save={async (points) => {
        try {
          await client.call('studio.rulePapers.setPoints', { params: { orgId, set, fileId: file.id }, body: { points, seen: file.revision } })
        } catch (error) {
          onMoved()
          throw error
        }
        onChanged(null)
      }}
    >
      <TextField id={`${id}-find`} type="search" label={t('studio.contentRules.papers.find')} value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" />
      <fieldset className="min-w-0">
        <legend className={`${LABEL} mb-1`}>{t('studio.contentRules.papers.csv.points')}</legend>
        <ul role="list" className="flex max-h-80 min-w-0 flex-col overflow-y-auto">
          {found.map((line) => (
            <li key={line.key} className="min-w-0">
              <label className="flex min-h-9 min-w-0 cursor-pointer items-start gap-2 rounded-md px-1 py-1.5 text-label-sm hover:bg-fill-hover has-focus-visible:ring-2 has-focus-visible:ring-inset has-focus-visible:ring-accent max-md:min-h-11">
                <input type="checkbox" checked={chosen.has(line.key)} onChange={() => turn(line.key)} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)] outline-none" data-point-choice={line.key} />
                <span className="min-w-0 wrap-anywhere"><span className="font-medium">{line.id}</span> {line.title}</span>
              </label>
            </li>
          ))}
        </ul>
        {found.length === 0 && <p className="text-label-sm">{t('studio.contentRules.papers.nothingFound')}</p>}
        {isTouched && chosen.size === 0 && <p role="alert" className="text-label-sm text-destructive" data-rules-problem="">{t('studio.contentRules.papers.pointsMissing')}</p>}
      </fieldset>
    </ChangeDialog>
  )
}

export function DeleteDialog({ file: { id, name, points }, client, orgId, set, onChanged, onMoved, onClose }: Steps & { file: StudioRulePaper; onClose(): void }) {
  const { t } = useTranslation()
  return (
    <ChangeDialog<true>
      name="papers-delete" title={t('studio.contentRules.papers.deleteTitle', { name })} about={<p>{t('studio.contentRules.papers.deleteAbout', { count: points.length, number: formatNumber(points.length) })}</p>} press={t('studio.contentRules.papers.delete')}
      problemOf={papersProblem} onClose={onClose} change={() => true}
      save={async () => {
        await untilGone(client.call('studio.rulePapers.delete', { params: { orgId, set, fileId: id } })).catch((error: unknown) => { onMoved(); throw error })
        onChanged(t('studio.contentRules.papers.deleted', { name }))
      }}
    >
      {null}
    </ChangeDialog>
  )
}
