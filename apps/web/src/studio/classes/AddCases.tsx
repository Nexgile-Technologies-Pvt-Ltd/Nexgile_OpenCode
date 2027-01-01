/** Puts cases in that people mark afterwards (FLW-6): one that somebody writes or pastes, or a table in which each row is one. */
import { useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ClassifyStep } from '@nexgile/agent-spec/schema'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_CLASS_LIMITS as L, type StudioClassCasesNew } from '@nexgile/platform-client'
import { fetchCode } from '@nexgile/ui/lazy-part'
import { formatBytes, formatList, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { FIELD, Labelled, Refused, saidOf, Segments } from '../judges/parts'
import { useOnce } from '../once'
import { useStep } from '../release/parts'
import type { CaseTable, CasesFound, WhyNoTable } from './case-file'
import { MOST_TABLE_BYTES, TABLE_KINDS, type StepName } from './steps'
import { classesProblem } from './words'

interface AddCasesProps {
  client: StudioClient
  params: { orgId: string; projectId: string } & StepName
  step: ClassifyStep
  /** How many cases the step can still get. */
  room: number
  onAdded(count: number): void
  onClose(): void
}
type Reader = typeof import('./case-file')
interface Chosen {
  name: string
  reader: Reader
  table: CaseTable
  classColumn: number | null
  looks: readonly number[]
}

const WHY_NOT: Readonly<Record<WhyNoTable, string>> = {
  too_large: 'studio.classes.add.not.too_large', password: 'studio.classes.add.not.password', damaged: 'studio.classes.add.not.damaged', empty: 'studio.classes.add.not.empty',
}
/** So many names stand in a sentence. */
const NAMED = 5

export function AddCases({ client, params, step, room, onAdded, onClose }: AddCasesProps) {
  const { t } = useTranslation()
  const id = useId()
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, classesProblem)
  const [way, setWay] = useState<'write' | 'table'>('write')
  const [text, setText] = useState('')
  const [right, setRight] = useState('')
  const [isSent, setIsSent] = useState(false)
  const [chosen, setChosen] = useState<Chosen | null>(null)
  const [whyNot, setWhyNot] = useState<{ name: string; why: WhyNoTable } | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const found = useMemo(() => chosen && chosen.reader.casesOf(chosen.table, step.classes, { classColumn: chosen.classColumn, looks: chosen.looks, room }), [chosen, step.classes, room])
  const missing = isSent && way === 'write' && text.trim() === '' ? t('studio.classes.add.textMissing') : undefined

  const choose = (file: File) => run('read', async () => {
    const reader = await fetchCode(() => import('./case-file'))
    // the size is looked at first: a film is not read whole
    const table = file.size > MOST_TABLE_BYTES ? 'too_large' : reader.tableIn(file.name, new Uint8Array(await file.arrayBuffer()))
    if (typeof table === 'string') {
      setChosen(null)
      return setWhyNot({ name: file.name, why: table })
    }
    const classColumn = reader.classColumnOf(table, step.classes)
    setWhyNot(null)
    setChosen({ name: file.name, reader, table, classColumn, looks: table.columns.flatMap((_, at) => (at === classColumn ? [] : [at])) })
  })
  const send = () => {
    setIsSent(true)
    const cases: StudioClassCasesNew['cases'] = way === 'table' ? (found?.cases ?? []) : text.trim() === '' ? [] : [{ of: text, class: right || null }]
    if (cases.length === 0) {
      document.getElementById(way === 'table' ? `${id}-choose` : `${id}-text`)?.focus()
      return
    }
    void run('add', async () => {
      await once(cases, (idempotencyKey) => client.call('studio.classes.add', { params, body: { cases } }, { idempotencyKey }))
      onAdded(cases.length)
    })
  }
  const count = way === 'table' ? (found?.cases.length ?? 0) : 1
  return (
    <SettingsDialog
      name="add-cases" wide="lg" scrollBody title={t('studio.classes.add.title')} description={<p>{t('studio.classes.add.about')}</p>} busy={busy !== null} onClose={onClose} onSubmit={send}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy !== null}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy !== null || (way === 'table' && count === 0)} data-send-cases={count}>{busy === 'add' ? t('studio.classes.saving') : t('studio.classes.add.send', { count, number: formatNumber(count) })}</PrimaryButton>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-4">
        <Segments<'write' | 'table'> name="way" label={t('studio.classes.add.way')} value={way} onChange={setWay} disabled={busy !== null} options={[['write', t('studio.classes.add.write')], ['table', t('studio.classes.add.table')]]} />
        {way === 'write' && (
          <>
            <Labelled id={`${id}-text`} label={t('studio.classes.add.text')} hint={t('studio.classes.add.textHint')} problem={missing}>
              <textarea {...saidOf(`${id}-text`, true, missing)} rows={8} dir="auto" value={text} maxLength={L.caseChars} disabled={busy !== null} onChange={(event) => setText(event.target.value)} className={`${FIELD} py-1.5`} data-case-text="" />
            </Labelled>
            <Labelled id={`${id}-class`} label={t('studio.classes.right')}>
              <select id={`${id}-class`} value={right} disabled={busy !== null} onChange={(event) => setRight(event.target.value)} className={`${FIELD} select-long-label h-9 w-full truncate`} data-case-class="">
                <option value="">{t('studio.classes.add.later')}</option>
                {step.classes.map((one) => <option key={one.id} value={one.id}>{written(one.title)}</option>)}
              </select>
            </Labelled>
          </>
        )}
        {way === 'table' && (
          <div className="flex min-w-0 flex-col gap-4">
            <div className="flex min-w-0 flex-col gap-2">
              <p id={`${id}-table-hint`} className="text-label-sm text-secondary">{t('studio.classes.add.tableHint')}</p>
              <input
                ref={picker} type="file" accept={TABLE_KINDS} hidden tabIndex={-1} data-case-file=""
                onChange={(event) => { const [file] = event.target.files ?? []; event.target.value = ''; if (file) void choose(file) }}
              />
              <SecondaryButton id={`${id}-choose`} type="button" aria-describedby={`${id}-table-hint`} disabled={busy !== null} onClick={() => picker.current?.click()} className="w-fit">{t('studio.classes.add.choose')}</SecondaryButton>
              <SaidHere>
                {whyNot && <p className="text-label-sm text-destructive wrap-anywhere" data-no-table={whyNot.why}>{t(WHY_NOT[whyNot.why], { name: whyNot.name, size: formatBytes(MOST_TABLE_BYTES) })}</p>}
                {chosen && <p dir="auto" className="text-label-sm wrap-anywhere" data-table-rows={chosen.table.rows.length}>{t('studio.classes.add.chosen', { name: chosen.name, count: chosen.table.rows.length, number: formatNumber(chosen.table.rows.length) })}</p>}
              </SaidHere>
            </div>
            {chosen && found && <Columns chosen={chosen} found={found} disabled={busy !== null} onChange={setChosen} />}
          </div>
        )}
        <Refused error={error} problemOf={classesProblem} />
      </div>
    </SettingsDialog>
  )
}

/** Which column says the class that is right, which ones the step looks at, and what comes out of it. */
function Columns({ chosen, found, disabled, onChange }: { chosen: Chosen; found: CasesFound; disabled: boolean; onChange(next: Chosen): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { table: { columns }, classColumn, looks } = chosen
  const [first] = found.cases
  const marked = found.cases.filter((one) => one.class != null).length
  const setClass = (at: number | null) => onChange({
    ...chosen, classColumn: at,
    // the column that was the class becomes one to look at, and the other way round
    looks: columns.flatMap((_, column) => (column !== at && (looks.includes(column) || column === classColumn) ? [column] : [])),
  })
  return (
    <>
      <Labelled id={`${id}-class`} label={t('studio.classes.add.classColumn')} hint={t('studio.classes.add.classColumnHint')}>
        <select id={`${id}-class`} aria-describedby={`${id}-class-hint`} value={classColumn ?? ''} disabled={disabled} onChange={(event) => setClass(event.target.value === '' ? null : Number(event.target.value))} className={`${FIELD} select-long-label h-9 w-full truncate`} data-class-column="">
          <option value="">{t('studio.classes.add.noColumn')}</option>
          {columns.map((name, at) => <option key={at} value={at}>{name}</option>)}
        </select>
      </Labelled>
      <fieldset className="flex min-w-0 flex-col gap-1" disabled={disabled} data-look-columns={looks.length}>
        <legend className="mb-1 text-label-sm font-medium">{t('studio.classes.add.looks')}</legend>
        <div className="flex max-h-40 min-w-0 flex-wrap gap-x-4 gap-y-1 overflow-y-auto">
          {columns.map((name, at) => at !== classColumn && (
            <label key={at} className="flex min-h-6 min-w-0 items-center gap-2 text-label-sm">
              <input
                type="checkbox" checked={looks.includes(at)} className="size-4 shrink-0 accent-[var(--accent-solid)]" data-look-column={name}
                onChange={(event) => onChange({ ...chosen, looks: columns.flatMap((_, column) => ((column === at ? event.target.checked : looks.includes(column)) ? [column] : [])) })}
              />
              <span dir="auto" className="min-w-0 wrap-anywhere">{name}</span>
            </label>
          ))}
        </div>
        <p className="text-label-sm text-secondary">{t(looks.length === 1 ? 'studio.classes.add.looksText' : 'studio.classes.add.looksData')}</p>
      </fieldset>
      <SaidHere>
        <ul className="flex min-w-0 list-disc flex-col gap-0.5 ps-5 text-label-sm marker:text-accent" data-cases-found={found.cases.length} data-cases-marked={marked}>
          <li>{t('studio.classes.add.found', { count: found.cases.length, number: formatNumber(found.cases.length), marked: formatNumber(marked) })}</li>
          {found.unknown > 0 && (
            <li className="wrap-anywhere" data-classes-unknown={found.unknown}>
              {t('studio.classes.add.unknown', { count: found.unknown, number: formatNumber(found.unknown), names: formatList(found.unknownNames.slice(0, NAMED)) })}
            </li>
          )}
          {found.leftOut > 0 && <li data-rows-left-out={found.leftOut}>{t('studio.classes.add.leftOut', { count: found.leftOut, number: formatNumber(found.leftOut), most: formatNumber(L.caseChars) })}</li>}
          {found.tooMany > 0 && <li data-rows-too-many={found.tooMany}>{t('studio.classes.add.tooMany', { count: found.tooMany, number: formatNumber(found.tooMany), most: formatNumber(L.cases) })}</li>}
        </ul>
      </SaidHere>
      {first && (
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-label-sm font-medium">{t('studio.classes.add.first')}</p>
          <div tabIndex={0} role="group" aria-label={t('studio.classes.add.first')} dir="auto" className="max-h-40 min-w-0 overflow-y-auto rounded-lg bg-sunken px-3 py-2 text-label-sm whitespace-pre-wrap outline-none wrap-anywhere focus-visible:ring-2 focus-visible:ring-accent" data-first-case="">{typeof first.of === 'string' ? first.of : JSON.stringify(first.of, null, 2)}</div>
        </div>
      )}
    </>
  )
}
