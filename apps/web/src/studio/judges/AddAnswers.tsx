/** Puts answers in that people mark afterwards: one that somebody writes or pastes, or several text files. */
import { startOf } from '@nexgile/agent-spec/cut'
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_JUDGE_LIMITS as L, type StudioJudgeAnswerNew } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { FOCUS, SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { useOnce } from '../once'
import { useStep } from '../release/parts'
import { FIELD, Labelled, Refused, saidOf, Segments } from './parts'
import { judgesProblem } from './words'

const ALWAYS = ['input', 'told', 'read', 'known'] as const
/** Only a judge that looks at the work gets these (EVA-1). */
const OF_WORK = ['talk', 'calls', 'searches', 'facts'] as const
type More = (typeof ALWAYS)[number] | (typeof OF_WORK)[number]
interface Written extends Record<More, string> {
  name: string
  text: string
}
const EMPTY: Written = { name: '', text: '', input: '', told: '', read: '', known: '', talk: '', calls: '', searches: '', facts: '' }

/** What a text file holds, or null for one that is no text. */
async function textOf(file: File): Promise<string | null> {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
    return text.includes('\0') ? null : text
  } catch {
    return null
  }
}

export function AddAnswers({ client, orgId, judgeId, looksAt, onAdded, onClose }: { client: StudioClient; orgId: string; judgeId: string; /** What the judge looks at. */ looksAt: readonly string[]; onAdded(count: number): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, judgesProblem)
  const [way, setWay] = useState<'write' | 'files'>('write')
  const [written, setWritten] = useState<Written>(EMPTY)
  const [files, setFiles] = useState<StudioJudgeAnswerNew[]>([])
  const [left, setLeft] = useState<string[]>([])
  const [isSent, setIsSent] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const more: More[] = [...ALWAYS, ...OF_WORK.filter((one) => looksAt.includes(one))]
  const missing = isSent && way === 'write' && written.name.trim() === ''
  const choose = async (chosen: readonly File[]) => {
    const taken: StudioJudgeAnswerNew[] = []
    const refused: string[] = []
    for (const file of chosen) {
      // the size is looked at first: a film is not read whole
      const text = file.size > L.answerChars * 4 || taken.length >= L.answersAtOnce ? null : await textOf(file)
      if (text === null || text.length > L.answerChars) refused.push(file.name)
      else taken.push({ name: startOf(file.name.replace(/\.[^.]{1,8}$/, ''), L.answerName) || startOf(file.name, L.answerName), text })
    }
    setFiles(taken)
    setLeft(refused)
  }
  const send = () => {
    setIsSent(true)
    const answers = way === 'files' ? files : written.name.trim() === '' ? [] : [{ name: written.name.trim(), text: written.text, ...Object.fromEntries(more.flatMap((field) => (written[field].trim() === '' ? [] : [[field, written[field]]]))) }]
    if (answers.length === 0) {
      document.getElementById(way === 'files' ? `${id}-choose` : `${id}-name`)?.focus()
      return
    }
    void run('add', async () => {
      await once(answers, (idempotencyKey) => client.call('studio.judges.addAnswers', { params: { orgId, judgeId }, body: { answers } }, { idempotencyKey }))
      onAdded(answers.length)
    })
  }
  return (
    <SettingsDialog
      name="add-answers" wide="lg" scrollBody title={t('studio.judges.add.title')} description={<p>{t('studio.judges.add.about')}</p>} busy={busy !== null} onClose={onClose} onSubmit={send}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy !== null}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy !== null || (way === 'files' && files.length === 0)} data-send-answers="">{busy ? t('studio.judges.saving') : t('studio.judges.add.send', { count: way === 'files' ? files.length : 1, number: formatNumber(way === 'files' ? files.length : 1) })}</PrimaryButton>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-4">
        <Segments<'write' | 'files'> name="way" label={t('studio.judges.add.way')} value={way} onChange={setWay} disabled={busy !== null} options={[['write', t('studio.judges.add.write')], ['files', t('studio.judges.add.files')]]} />
        {way === 'write' && (
          <>
            <TextField
              id={`${id}-name`} label={t('studio.judges.add.name')} hint={t('studio.judges.add.nameHint')} value={written.name} maxLength={L.answerName} dir="auto" autoComplete="off" disabled={busy !== null} aria-required="true" error={missing ? t('studio.judges.add.nameMissing') : null}
              onChange={(event) => setWritten({ ...written, name: event.target.value })} data-answer-name=""
            />
            <Labelled id={`${id}-text`} label={t('studio.judges.add.text')} hint={t('studio.judges.add.textHint')}>
              <textarea {...saidOf(`${id}-text`, true, undefined)} rows={8} dir="auto" value={written.text} maxLength={L.answerChars} disabled={busy !== null} onChange={(event) => setWritten({ ...written, text: event.target.value })} className={`${FIELD} w-full resize-y py-1.5`} data-answer-text="" />
            </Labelled>
            <details className="min-w-0">
              <summary className={`w-fit cursor-pointer rounded-md py-1 text-label-sm font-medium text-accent ${FOCUS}`}>{t('studio.judges.add.more')}</summary>
              <div className="mt-2 flex min-w-0 flex-col gap-3">
                {more.map((field) => (
                  <Labelled key={field} id={`${id}-${field}`} label={t(`studio.judges.texts.${field}`)}>
                    <textarea id={`${id}-${field}`} rows={3} dir="auto" value={written[field]} maxLength={L.answerChars} disabled={busy !== null} onChange={(event) => setWritten({ ...written, [field]: event.target.value })} className={`${FIELD} w-full resize-y py-1.5`} data-answer-field={field} />
                  </Labelled>
                ))}
              </div>
            </details>
          </>
        )}
        {way === 'files' && (
          <div className="flex min-w-0 flex-col gap-2">
            <p id={`${id}-files-hint`} className="text-label-sm text-secondary">{t('studio.judges.add.filesHint', { most: formatNumber(L.answersAtOnce), characters: formatNumber(L.answerChars) })}</p>
            <input
              ref={picker} type="file" multiple accept=".txt,.md,.markdown,.eml,.html,.json,text/*" hidden tabIndex={-1} data-answer-files=""
              onChange={(event) => { const chosen = [...(event.target.files ?? [])]; event.target.value = ''; if (chosen.length > 0) void choose(chosen) }}
            />
            <SecondaryButton id={`${id}-choose`} type="button" aria-describedby={`${id}-files-hint`} disabled={busy !== null} onClick={() => picker.current?.click()} className="w-fit">{t('studio.judges.add.choose')}</SecondaryButton>
            <SaidHere>
              {files.length > 0 && <p className="text-label-sm" data-files-chosen={files.length}>{t('studio.judges.add.chosen', { count: files.length, number: formatNumber(files.length), names: formatList(files.slice(0, 5).map(({ name }) => name)) })}</p>}
              {left.length > 0 && <p className="text-label-sm text-destructive wrap-anywhere" data-files-refused={left.length}>{t('studio.judges.add.refused', { count: left.length, number: formatNumber(left.length), names: formatList(left.slice(0, 5)) })}</p>}
            </SaidHere>
          </div>
        )}
        <Refused error={error} />
      </div>
    </SettingsDialog>
  )
}
