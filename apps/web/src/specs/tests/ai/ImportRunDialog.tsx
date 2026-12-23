/**
 * What a run of a test set came to, from the file of the program that ran it (DSI-7): which model and which day, then the counts,
 * the groups and what they mean for each target, before anything is stored.
 */
import { useCallback, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AI_TEST_LIMITS, type AiTestResultImport, type AiTestSetVersion } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { FIELD, LABEL, TestsProblemNotice } from '../parts'
import { FileField, HINT, RowProblems, useFileLook } from './file-parts'
import { EXAMPLES } from './model'
import { CountsLine, GroupTable, TargetRows } from './run-parts'

const L = AI_TEST_LIMITS

export interface ImportRunDialogProps {
  orgId: string
  projectId: string
  client: SpecsClient
  setId: string
  setName: string
  /** The newest first. */
  versions: readonly Pick<AiTestSetVersion, 'version' | 'cases'>[]
  /** Of the last run, to begin with. */
  model: string
  /** `2026-12-23`, where the person is. */
  today: string
  onImported(answer: AiTestResultImport): void
  onClose(): void
}

interface Query {
  model: string
  ranOn?: string
  version?: number
  sheet?: string
}

export function ImportRunDialog({ orgId, projectId, client, setId, setName, versions, model: lastModel, today, onImported, onClose }: ImportRunDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const [model, setModel] = useState(lastModel)
  const [ranOn, setRanOn] = useState(today)
  const [version, setVersion] = useState(versions[0]?.version ?? 1)
  const [pressed, setPressed] = useState(false)
  const [modelField, dayField] = [useRef<HTMLInputElement>(null), useRef<HTMLInputElement>(null)]
  const send = useCallback(
    (rawBody: { contentType: string; bytes: Uint8Array }, query: Query, isCheck: boolean, signal?: AbortSignal) =>
      client.call('specs.aiTestSets.importResult', { params: { orgId, projectId, setId }, query: { ...query, check: isCheck ? 'true' : 'false' } }, { rawBody, ...(signal ? { signal } : {}) }),
    [client, orgId, projectId, setId],
  )
  const { file, seen, busy, problem, setProblem, look, choose, store } = useFileLook<Query, AiTestResultImport>(send)
  const isOff = busy === 'importing'
  const isModelMissing = model.trim() === ''
  const isDayMissing = ranOn === ''
  const sheetOf = (answer: AiTestResultImport | null) => (answer?.sheet && answer.sheets.length > 1 ? { sheet: answer.sheet } : {})
  // a look needs a model too: it says nothing about it, so any will do until the person wrote one
  const queryOf = (over: Partial<Query> = {}): Query => ({ model: model.trim() || '-', ...(ranOn ? { ranOn } : {}), version, ...sheetOf(seen), ...over })

  function submit() {
    setPressed(true)
    if (isModelMissing) return modelField.current?.focus()
    if (isDayMissing) return dayField.current?.focus()
    if (!seen || seen.problemCount > 0) return
    void store(queryOf(), onImported)
  }

  return (
    <SettingsDialog
      name="import-ai-run"
      wide="lg"
      scrollBody
      title={t('specs.ai.sets.importRunOf', { name: setName })}
      description={<p>{t('specs.ai.sets.importRunHelp')}</p>}
      busy={isOff}
      onClose={onClose}
      onSubmit={submit}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={isOff}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={!seen || busy !== null || seen.problemCount > 0} data-ai-run-submit="">{t(isOff ? 'specs.tests.import.importing' : 'specs.ai.sets.importRun')}</PrimaryButton>
        </>
      }
    >
      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
        <TextField
          ref={modelField}
          id={`${id}-model`}
          label={t('specs.ai.sets.model')}
          hint={t('specs.ai.sets.modelHint')}
          error={pressed && isModelMissing ? t('specs.ai.sets.modelMissing') : null}
          value={model}
          maxLength={L.modelChars}
          disabled={isOff}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setModel(event.target.value)}
          data-ai-model=""
        />
        <TextField
          ref={dayField}
          id={`${id}-day`}
          type="date"
          label={t('specs.ai.sets.ranOn')}
          error={pressed && isDayMissing ? t('specs.ai.sets.dayMissing') : null}
          value={ranOn}
          disabled={isOff}
          onChange={(event) => {
            const day = event.target.value
            setRanOn(day)
            setProblem(null)
            // whether it is the last run depends on the day
            if (file && day) void look(file, queryOf({ ranOn: day }))
          }}
          data-ai-day=""
        />
        {versions.length > 1 && (
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={`${id}-version`} className={LABEL}>{t('specs.ai.sets.versionRan')}</label>
            <select
              id={`${id}-version`}
              className={FIELD}
              value={version}
              disabled={isOff}
              onChange={(event) => {
                const next = Number(event.target.value)
                setVersion(next)
                if (file) void look(file, queryOf({ version: next }))
              }}
              data-ai-version=""
            >
              {versions.map((v) => <option key={v.version} value={v.version}>{t('specs.ai.sets.versionCases', { version: v.version, count: v.cases, cases: formatNumber(v.cases) })}</option>)}
            </select>
          </div>
        )}
      </div>
      <FileField
        file={file}
        busy={busy}
        said={seen ? t('specs.ai.sets.ran', { count: seen.counts.cases, cases: formatNumber(seen.counts.cases) }) : ''}
        hint={t('specs.ai.sets.runHint')}
        example={EXAMPLES.run}
        sheets={seen?.sheets ?? []}
        sheet={seen?.sheet ?? null}
        onSheet={(sheet) => file && void look(file, queryOf({ sheet }))}
        onChoose={(picked) => void choose(picked, queryOf({ sheet: undefined }))}
      />
      {seen && <RunPreview seen={seen} />}
      <TestsProblemNotice problem={problem} />
      {problem?.rows && <RowProblems title={t('specs.ai.sets.unreadableRows')} problems={problem.rows} count={Number(problem.values?.count ?? problem.rows.length)} />}
    </SettingsDialog>
  )
}

/** What the file says about the run, and what that means for the targets. */
export function RunPreview({ seen }: { seen: AiTestResultImport }) {
  const { t } = useTranslation()
  const without = seen.ofCases - seen.counts.cases
  if (seen.problemCount > 0) {
    return (
      <div className="flex min-w-0 flex-col gap-3 text-label-sm" data-ai-run-preview="refused">
        <Notice>{t('specs.ai.sets.refused.rowsUnreadable', { count: seen.problemCount, found: formatNumber(seen.problemCount) })}</Notice>
        <RowProblems title={t('specs.ai.sets.unreadableRows')} problems={seen.problems} count={seen.problemCount} />
      </div>
    )
  }
  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-md border border-border bg-sunken p-3 text-label-sm" data-ai-run-preview={`${seen.counts.right}/${seen.counts.cases}`}>
      <p className="font-medium"><CountsLine counts={seen.counts} /></p>
      {without > 0 && <Notice tone="info">{t('specs.ai.sets.withoutResult', { count: without, cases: formatNumber(without) })}</Notice>}
      {!seen.isLatest && <Notice tone="info">{t('specs.ai.sets.older')}</Notice>}
      {(seen.groups.length > 1 || seen.groups[0]?.group) && <GroupTable groups={seen.groups} />}
      <section className="flex min-w-0 flex-col gap-1.5">
        <h3 className={LABEL}>{t('specs.ai.sets.targets')}</h3>
        {seen.targets.length === 0 ? <p className={HINT} data-ai-no-targets="">{t('specs.ai.sets.noTargets')}</p> : <TargetRows targets={seen.targets} at={null} />}
      </section>
    </div>
  )
}
