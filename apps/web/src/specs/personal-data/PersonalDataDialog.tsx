/**
 * DSI-6 step 4: a person decides about the personal data found in a knowledge file. For each kind the dialog says how
 * many there are, in which columns or lines, with examples that are partly covered (read from the file when the dialog
 * opens, `specs.knowledge.personalData.examples`), and offers to hide the values, to leave their columns out, or to keep
 * them with a reason, which goes into the audit log. **Don't store it** deletes the version (the file, when it has no
 * other).
 *
 * - The organisation's policy shows: a kind it always hides has no choice, and one it refuses leaves only the deletion.
 * - The values of a PDF and of a note written in the editor cannot be hidden: the dialog says so, with what to do.
 * - Nothing is chosen for a person where hiding is not possible: keeping is a choice of its own.
 */
import { LoadingStatus } from '../../shell/LoadingState'
import { useEffect, useId, useState, type ComponentType } from 'react'
import { useTranslation } from 'react-i18next'
import { PERSONAL_DATA_REASON_MAX_CHARS, type KnowledgeFile, type KnowledgePersonalData, type KnowledgePersonalDataDecision, type PersonalDataFinding, type PersonalDataKind, type PlatformClient } from '@nexgile/platform-client'
import { DangerButton, Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { formatDateTime } from '../../format'
import { SettingsDialog, type SettingsDialogProps } from '../../settings/components/SettingsDialog'
import type { SpecsProblem } from '../specs-errors'
import { choiceOf, columnWords, decisionOf, firstChoices, foundWords, KIND_KEYS, onlyDelete, refusedKinds, type KindChoice, type KindChoices } from './model'

type Examples = Partial<Record<PersonalDataKind, string[]>>

export interface PersonalDataDialogViewProps {
  file: Pick<KnowledgeFile, 'name' | 'documentId'>
  data: KnowledgePersonalData
  /** null while they are read from the file. */
  examples: Examples | null
  locale: string
  busy: boolean
  problem: SpecsProblem | null
  onDecide(body: KnowledgePersonalDataDecision): void
  onClose(): void
  /** What it is drawn in: a dialog, which needs a page (the tests draw its parts without one). */
  Frame?: ComponentType<SettingsDialogProps>
}

const HIDE_FAILURES: Readonly<Record<NonNullable<KnowledgePersonalData['hideFailure']>, string>> = {
  cannot_hide: 'specs.personalData.dialog.failedCannotHide',
  not_hidden: 'specs.personalData.dialog.failedNotHidden',
}

/** One kind: what was found, where, and what becomes of it. */
function Finding({ finding, data, examples, choice, busy, onChoose }: { finding: PersonalDataFinding; data: KnowledgePersonalData; examples: Examples | null; choice: KindChoice | undefined; busy: boolean; onChoose(choice: KindChoice): void }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const locale = i18n.language || 'en'
  const rule = data.policy[finding.kind]
  const shown = examples?.[finding.kind] ?? []
  const options: Array<{ value: KindChoice; words: string }> = [
    ...(data.canHide ? [{ value: 'hide' as const, words: 'specs.personalData.dialog.hide' }] : []),
    ...(data.canHide && finding.columns.length > 0 ? [{ value: 'leave_out' as const, words: 'specs.personalData.dialog.leaveOut' }] : []),
    { value: 'keep', words: 'specs.personalData.dialog.keep' },
  ]
  return (
    <fieldset className="flex min-w-0 flex-col gap-2 rounded-md border border-border px-3 pb-3 pt-1" disabled={busy} data-personal-data-kind={finding.kind}>
      <legend className="px-1 text-label-sm font-semibold">{foundWords(t, [finding], locale)}</legend>
      {examples === null ? (
        <p className="text-label-sm text-foreground/70" data-answer-waits="">{t('specs.personalData.dialog.examplesLoading')}</p>
      ) : (
        shown.length > 0 && (
          <p className="break-words text-label-sm" data-personal-data-examples="">
            {t('specs.personalData.dialog.examples', { examples: shown.join(', ') })}
          </p>
        )
      )}
      {(finding.columns.length > 0 || finding.lines.length > 0) && (
        <ul className="flex flex-col gap-0.5 break-words text-label-sm text-foreground/80" data-personal-data-where="">
          {finding.columns.map((c) => (
            <li key={`${c.table}:${c.column}`}>{columnWords(t, c)}</li>
          ))}
          {finding.lines.length > 0 && <li>{t('specs.personalData.where.lines', { count: finding.lines.length, lines: finding.lines.join(', ') })}</li>}
        </ul>
      )}
      {rule === 'mask' && <p className={`text-label-sm ${data.canHide ? '' : 'text-destructive'}`}>{t(data.canHide ? 'specs.personalData.dialog.alwaysHidden' : 'specs.personalData.dialog.alwaysHiddenCannot')}</p>}
      {rule === 'refuse' && <p className="text-label-sm text-destructive">{t('specs.personalData.dialog.refusedKind')}</p>}
      {rule === 'ask' && (
        <div role="radiogroup" aria-label={t('specs.personalData.dialog.choiceOf', { kind: t(KIND_KEYS[finding.kind].name) })} className="flex flex-wrap gap-x-4 gap-y-1">
          {options.map((o) => (
            <label key={o.value} className="inline-flex min-h-6 items-center gap-2 text-label-sm">
              <input type="radio" name={`${id}-choice`} value={o.value} checked={choice === o.value} onChange={() => onChoose(o.value)} className="accent-[var(--color-accent)]" data-personal-data-choice={o.value} />
              {t(o.words, { count: finding.columns.length })}
            </label>
          ))}
        </div>
      )}
    </fieldset>
  )
}

export function PersonalDataDialogView({ file, data, examples, locale, busy, problem, onDecide, onClose, Frame = SettingsDialog }: PersonalDataDialogViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const [choices, setChoices] = useState<KindChoices>(() => firstChoices(data))
  const [reason, setReason] = useState('')
  const [missing, setMissing] = useState<'choice' | 'reason' | null>(null)
  const [deleting, setDeleting] = useState(false)
  const refused = refusedKinds(data).length > 0
  const goes = onlyDelete(data)
  const { hide, kept } = choiceOf(data, choices)
  const hides = hide.length > 0
  const held = data.state === 'held'
  const note = file.documentId !== null
  const shown = data.findings.filter((f) => data.policy[f.kind] !== 'allow')

  function store() {
    const next = decisionOf(data, choices, reason)
    if ('missing' in next) return setMissing(next.missing)
    setMissing(null)
    onDecide(next.body)
  }

  const discard = () => onDecide({ decision: 'discard', version: data.version })
  return (
    <Frame
      name="personal-data"
      title={t('specs.personalData.dialog.title', { name: file.name })}
      description={
        <>
          <p>{t(held ? 'specs.personalData.dialog.held' : note ? 'specs.personalData.dialog.listedNote' : 'specs.personalData.dialog.listed', { until: data.deleteAt ? formatDateTime(data.deleteAt, { locale }) : '' })}</p>
          <p className="text-foreground/70">{t('specs.personalData.dialog.notEverything')}</p>
        </>
      }
      wide="lg"
      scrollBody
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        if (!busy && !goes && !deleting) store()
      }}
      actions={
        deleting ? (
          <span className="flex flex-wrap items-center justify-end gap-2" role="group" aria-label={t('specs.personalData.dialog.deleteAsk')}>
            <span className="text-label-sm">{t(data.version > 1 && !note ? 'specs.personalData.dialog.deleteVersionAsk' : 'specs.personalData.dialog.deleteAsk')}</span>
            <SecondaryButton onClick={() => setDeleting(false)} disabled={busy}>{t('specs.knowledge.cancel')}</SecondaryButton>
            <DangerButton onClick={discard} disabled={busy} autoFocus data-personal-data-discard-confirm="">{t('specs.knowledge.deleteYes')}</DangerButton>
          </span>
        ) : (
          <>
            <SecondaryButton onClick={onClose} disabled={busy} data-personal-data-cancel="">{t('specs.knowledge.cancel')}</SecondaryButton>
            <DangerButton onClick={held ? discard : () => setDeleting(true)} disabled={busy} data-personal-data-discard="">
              {t(held ? 'specs.personalData.dialog.discard' : note ? 'specs.personalData.dialog.deleteNote' : 'specs.personalData.dialog.delete')}
            </DangerButton>
            {!goes && (
              <PrimaryButton type="submit" disabled={busy} data-personal-data-store="">
                {t(busy ? 'specs.personalData.dialog.saving' : hides ? (held ? 'specs.personalData.dialog.hideAndStore' : 'specs.personalData.dialog.hideNow') : held ? 'specs.personalData.dialog.storeAsIs' : 'specs.personalData.dialog.keepNow')}
              </PrimaryButton>
            )}
          </>
        )
      }
    >
      {data.hideFailure && <Notice>{t(HIDE_FAILURES[data.hideFailure])}</Notice>}
      {refused && <Notice>{t('specs.personalData.dialog.refused')}</Notice>}
      {!data.canHide && !refused && !data.hideFailure && <Notice tone="info">{t(note ? 'specs.personalData.dialog.noteCannotHide' : 'specs.personalData.dialog.cannotHide')}</Notice>}
      {shown.map((f) => (
        <Finding
          key={f.kind}
          finding={f}
          data={data}
          examples={examples}
          choice={choices[f.kind]}
          busy={busy}
          onChoose={(choice) => {
            setMissing(null)
            setChoices((c) => ({ ...c, [f.kind]: choice }))
          }}
        />
      ))}
      {!goes && kept.length > 0 && (
        <TextField
          id={`${id}-reason`}
          label={t('specs.personalData.reason.label')}
          hint={t('specs.personalData.reason.hint')}
          value={reason}
          maxLength={PERSONAL_DATA_REASON_MAX_CHARS}
          onChange={(e) => {
            setMissing(null)
            setReason(e.target.value)
          }}
          error={missing === 'reason' ? t('specs.personalData.errors.reason') : null}
          disabled={busy}
          required
          data-personal-data-reason=""
        />
      )}
      {!goes && hides && data.earlierVersions > 0 && <Notice tone="info">{t('specs.personalData.dialog.earlier', { count: data.earlierVersions })}</Notice>}
      {missing === 'choice' && <Notice>{t('specs.personalData.dialog.chooseEach')}</Notice>}
      {problem && <Notice>{t(problem.key, problem.values)}</Notice>}
    </Frame>
  )
}

export interface PersonalDataDialogProps {
  orgId: string
  file: KnowledgeFile
  client: Pick<PlatformClient, 'call'>
  locale: string
  /** The words of a failed call. */
  problemOf(error: unknown): SpecsProblem
  /** The file as it is now, or null when it is gone. */
  onDecided(file: KnowledgeFile | null, body: KnowledgePersonalDataDecision): void
  /** The file, or what was found in it, is not there any more. */
  onGone(problem: SpecsProblem): void
  onClose(): void
}

export function PersonalDataDialog({ orgId, file, client, locale, problemOf, onDecided, onGone, onClose }: PersonalDataDialogProps) {
  const { t } = useTranslation()
  const [data, setData] = useState<KnowledgePersonalData | null>(null)
  const [examples, setExamples] = useState<Examples | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const params = { orgId, fileId: file.id }

  useEffect(() => {
    let live = true
    client.call('specs.knowledge.personalData.get', { params }).then(
      (found) => live && setData(found),
      (error) => live && onGone(problemOf(error)),
    )
    // the dialog works without them
    client.call('specs.knowledge.personalData.examples', { params }).then(
      (answer) => live && setExamples(Object.fromEntries(answer.examples.map((e) => [e.kind, e.values]))),
      () => live && setExamples({}),
    )
    return () => {
      live = false
    }
    // read once, when it opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function decide(body: KnowledgePersonalDataDecision) {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      const answer = await client.call('specs.knowledge.personalData.decide', { params, body })
      onDecided(answer.file, body)
    } catch (error) {
      setProblem(problemOf(error))
      setBusy(false)
    }
  }

  if (!data) {
    return (
      <SettingsDialog name="personal-data" title={t('specs.personalData.dialog.title', { name: file.name })} onClose={onClose} actions={<SecondaryButton onClick={onClose}>{t('specs.knowledge.cancel')}</SecondaryButton>}>
        <LoadingStatus>{t('specs.knowledge.loading')}</LoadingStatus>
      </SettingsDialog>
    )
  }
  return <PersonalDataDialogView file={file} data={data} examples={examples} locale={locale} busy={busy} problem={problem} onDecide={(body) => void decide(body)} onClose={onClose} />
}
