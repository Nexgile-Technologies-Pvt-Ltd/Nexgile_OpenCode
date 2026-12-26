/**
 * A test set from a file, or a new version of one (DSI-7): the person picks the file, sees which cases it has, what is left out and
 * what is new in it, and imports it then.
 */
import { useCallback, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AI_TEST_LIMITS, type AiTestSetImport } from '@nexgile/platform-client'
import { FEWEST_AI_CASES } from '@nexgile/spec-model/ai-behavior'
import { formatList, formatNumber } from '../../../format'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { LABEL, TestsProblemNotice } from '../parts'
import { FileField, HINT, RowProblems, useFileLook } from './file-parts'
import { EXAMPLES, nameAfterFile } from './model'

const L = AI_TEST_LIMITS

export interface ImportTestSetDialogProps {
  orgId: string
  projectId: string
  client: SpecsClient
  /** A new version of this one; null: a new test set. */
  set: { id: string; name: string } | null
  /** The name that a target asks for. */
  name?: string
  onImported(answer: AiTestSetImport): void
  onClose(): void
}

interface Query {
  name?: string
  sheet?: string
}

export function ImportTestSetDialog({ orgId, projectId, client, set, name: wanted = '', onImported, onClose }: ImportTestSetDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const [name, setName] = useState(wanted)
  const [pressed, setPressed] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  /** The file chosen last, also one that was too large to be looked at: the name follows it until somebody writes their own. */
  const named = useRef<string | null>(null)
  const setId = set?.id
  const send = useCallback(
    (rawBody: { contentType: string; bytes: Uint8Array }, query: Query, isCheck: boolean, signal?: AbortSignal) =>
      client.call('specs.aiTestSets.import', { params: { orgId, projectId }, query: { ...query, ...(setId ? { set: setId } : {}), check: isCheck ? 'true' : 'false' } }, { rawBody, ...(signal ? { signal } : {}) }),
    [client, orgId, projectId, setId],
  )
  const { file, seen, busy, problem, setProblem, look, choose, store } = useFileLook<Query, AiTestSetImport>(send)
  const isNameMissing = !set && name.trim() === ''
  const isOff = busy === 'importing'

  function submit() {
    setPressed(true)
    if (isNameMissing) return field.current?.focus()
    if (!seen || seen.isSame) return
    void store({ ...(set ? {} : { name: name.trim() }), ...(seen.sheet && seen.sheets.length > 1 ? { sheet: seen.sheet } : {}) }, onImported)
  }

  return (
    <SettingsDialog
      name="import-ai-test-set"
      wide="lg"
      scrollBody
      title={set ? t('specs.ai.sets.newVersionOf', { name: set.name }) : t('specs.ai.sets.importTitle')}
      description={<p>{t(set ? 'specs.ai.sets.newVersionHelp' : 'specs.ai.sets.importHelp')}</p>}
      busy={isOff}
      onClose={onClose}
      onSubmit={submit}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={isOff}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={!seen || busy !== null || seen.isSame} data-ai-import-submit="">
            {isOff ? t('specs.tests.import.importing') : seen && !seen.isSame ? t('specs.ai.sets.importCases', { count: seen.cases, cases: formatNumber(seen.cases) }) : t('specs.tests.import.submit')}
          </PrimaryButton>
        </>
      }
    >
      <FileField
        file={file}
        busy={busy}
        said={seen ? t('specs.ai.sets.holds', { count: seen.cases, cases: formatNumber(seen.cases) }) : ''}
        hint={t('specs.ai.sets.casesHint', { max: formatNumber(L.cases) })}
        example={EXAMPLES.cases}
        sheets={seen?.sheets ?? []}
        sheet={seen?.sheet ?? null}
        onSheet={(sheet) => file && void look(file, { sheet })}
        onChoose={(picked) => {
          const next = nameAfterFile({ name, file: named.current }, picked.name)
          named.current = next.file
          setName(next.name)
          void choose(picked, {})
        }}
      />
      {!set && (
        <TextField
          ref={field}
          id={`${id}-name`}
          label={t('specs.ai.sets.name')}
          hint={t('specs.ai.sets.nameHint')}
          error={pressed && isNameMissing ? t('specs.ai.sets.nameMissing') : null}
          value={name}
          maxLength={L.nameChars}
          disabled={isOff}
          autoComplete="off"
          onChange={(event) => {
            setName(event.target.value)
            setProblem(null)
          }}
          data-ai-set-name=""
        />
      )}
      {seen && <TestSetPreview seen={seen} />}
      <TestsProblemNotice problem={problem} />
      {problem?.rows && <RowProblems title={t('specs.ai.sets.unreadableRows')} problems={problem.rows} count={problem.values?.count === undefined ? problem.rows.length : Number(problem.values.count)} />}
    </SettingsDialog>
  )
}

/** What an import would store. */
export function TestSetPreview({ seen }: { seen: AiTestSetImport }) {
  const { t } = useTranslation()
  const { changes, groups } = seen
  const isOrderOnly = !seen.isSame && changes !== null && changes.added + changes.changed + changes.gone === 0
  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-md border border-border bg-sunken p-3 text-label-sm" data-ai-preview={seen.cases}>
      <p className="font-medium">{t('specs.ai.sets.holds', { count: seen.cases, cases: formatNumber(seen.cases) })}</p>
      {(groups.length > 1 || groups[0]?.group) && (
        <ul className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-foreground/70" aria-label={t('specs.ai.sets.groups')}>
          {groups.map((g) => <li key={g.group} className="min-w-0 wrap-anywhere" data-ai-preview-group={g.group}><bdi>{g.group || t('specs.ai.sets.noGroup')}</bdi>: {formatNumber(g.cases)}</li>)}
        </ul>
      )}
      {seen.isSame && <p data-ai-same="">{t('specs.ai.sets.same', { version: seen.version })}</p>}
      {!seen.isSame && changes && (
        <p data-ai-changes={`${changes.added}/${changes.changed}/${changes.gone}`}>
          {t('specs.ai.sets.versionIs', { version: seen.version })}{' '}
          {isOrderOnly ? t('specs.ai.sets.orderOnly') : <Changes changes={changes} />}
        </p>
      )}
      {seen.cases < FEWEST_AI_CASES && <Notice tone="info">{t('specs.ai.sets.small', { fewest: FEWEST_AI_CASES })}</Notice>}
      {seen.hidden > 0 && <Notice tone="info">{t('specs.ai.sets.hidden', { count: seen.hidden, cells: formatNumber(seen.hidden) })}</Notice>}
      {seen.personal > 0 && <Notice tone="info">{t(seen.personal > seen.personalRows.length ? 'specs.ai.sets.personalMany' : 'specs.ai.sets.personal', { count: seen.personal, cases: formatNumber(seen.personal), rows: formatList(seen.personalRows.map((row) => formatNumber(row))) })}</Notice>}
      <RowProblems title={t('specs.ai.sets.leftOut', { count: seen.problemCount, rows: formatNumber(seen.problemCount) })} problems={seen.problems} count={seen.problemCount} />
      {seen.ignored.length > 0 && <p className="text-foreground/70 wrap-anywhere" data-ai-ignored={seen.ignored.length}>{t('specs.ai.sets.ignored', { count: seen.ignored.length, columns: formatList(seen.ignored) })}</p>}
      <section className="flex min-w-0 flex-col gap-1.5">
        <h3 className={LABEL}>{t('specs.ai.sets.first')}</h3>
        <ol className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border bg-background">
          {seen.first.map((c) => (
            <li key={c.position} className="flex min-w-0 flex-col gap-0.5 px-3 py-2" data-ai-first={c.position}>
              <p className="line-clamp-2 min-w-0 wrap-anywhere"><bdi>{c.input}</bdi></p>
              <p className={`line-clamp-2 min-w-0 wrap-anywhere ${HINT}`}><bdi>{c.expected || c.rules}</bdi></p>
            </li>
          ))}
        </ol>
      </section>
    </div>
  )
}

/** `2 added, 1 changed`: what a version changed in the one before. */
export function Changes({ changes }: { changes: { added: number; changed: number; gone: number } }) {
  const { t } = useTranslation()
  const parts = [
    changes.added > 0 ? t('specs.ai.sets.added', { count: changes.added, cases: formatNumber(changes.added) }) : null,
    changes.changed > 0 ? t('specs.ai.sets.changed', { count: changes.changed, cases: formatNumber(changes.changed) }) : null,
    changes.gone > 0 ? t('specs.ai.sets.gone', { count: changes.gone, cases: formatNumber(changes.gone) }) : null,
  ].filter((part): part is string => part !== null)
  return <>{parts.length > 0 ? formatList(parts) : t('specs.ai.sets.orderOnly')}</>
}
