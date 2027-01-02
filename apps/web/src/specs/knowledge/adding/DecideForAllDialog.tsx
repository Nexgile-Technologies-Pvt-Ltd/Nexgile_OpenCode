/**
 * EAS-4: a folder with the lists of a company brings forty files that each wait for a decision about the personal data in them (DSI-6). One
 * decision holds for all of them: the values are hidden, or stay with one reason, or none of the files is stored. A file that cannot be
 * decided that way, such as a PDF in which nothing can be hidden, goes on waiting, and is counted.
 */
import { useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PERSONAL_DATA_REASON_MAX_CHARS, type KnowledgePersonalData, type PersonalDataCount, type PersonalDataKind } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { LoadingStatus } from '../../../shell/LoadingState'
import { foundWords } from '../../personal-data/model'
import type { SpecsProblem } from '../../specs-errors'
import { knowledgeProblem } from '../model'
import { decisionFor, isReason, type DecideHow } from './decide-all'
import { forEach } from './for-each'
import type { AddEntry, AddLine } from './line'

const HOW: readonly DecideHow[] = ['hide', 'keep', 'discard']
const AT_A_TIME = 4

export interface DecideForAllDialogProps {
  line: AddLine
  orgId: string
  entries: readonly AddEntry[]
  locale: string
  onClose(): void
  /** So many were decided about, and so many still wait. */
  onDecided(done: number, left: number): void
}

export function DecideForAllDialog({ line, orgId, entries, locale, onClose, onDecided }: DecideForAllDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  // the files that it was opened for: those that are decided leave the list while it works
  const [files] = useState(() => entries.flatMap(({ file }) => file ?? []))
  const [data, setData] = useState<ReadonlyMap<string, KnowledgePersonalData> | null>(null)
  const [how, setHow] = useState<DecideHow | null>(null)
  const [reason, setReason] = useState('')
  const [isMissing, setMissing] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  /** How far it is, while it works. */
  const [work, setWork] = useState<{ done: number; of: number } | null>(null)

  useEffect(() => {
    let isHere = true
    const found = new Map<string, KnowledgePersonalData>()
    forEach(files, AT_A_TIME, async ({ id: fileId }) => {
      try {
        found.set(fileId, await line.patient(() => line.client.call('specs.knowledge.personalData.get', { params: { orgId, fileId } })))
      } catch (error) {
        // somebody decided about it meanwhile, or it is gone
        if (isHere && !knowledgeProblem(error).gone) setProblem(knowledgeProblem(error))
      }
    }).then(() => isHere && setData(found), () => undefined)
    return () => {
      isHere = false
    }
  }, [files, line, orgId])

  const total = useMemo(() => {
    const counts = new Map<PersonalDataKind, number>()
    for (const { personalData } of files) for (const { kind, count } of personalData?.found ?? []) counts.set(kind, (counts.get(kind) ?? 0) + count)
    return [...counts].map(([kind, count]): PersonalDataCount => ({ kind, count }))
  }, [files])
  // any reason tells whether a file can be kept with one
  const possible = (one: DecideHow): number => (data === null ? 0 : [...data.values()].filter((d) => decisionFor(d, one, 'a reason that is long enough') !== null).length)
  const isBusy = work !== null

  async function decide() {
    if (isBusy || data === null || how === null) return
    if (how === 'keep' && !isReason(reason)) return setMissing(true)
    setProblem(null)
    let [count, last]: [number, SpecsProblem | null] = [0, null]
    const chosen = [...data].flatMap(([fileId, one]) => {
      const body = decisionFor(one, how, reason)
      return body ? [{ fileId, body }] : []
    })
    setWork({ done: 0, of: chosen.length })
    await forEach(chosen, AT_A_TIME, async ({ fileId, body }) => {
      try {
        const { file } = await line.patient(() => line.client.call('specs.knowledge.personalData.decide', { params: { orgId, fileId }, body }))
        if (file) line.put(file)
        else line.drop([fileId])
        setWork({ done: ++count, of: chosen.length })
        // when one of the others fails, these are not asked about again
        setData((now) => new Map([...(now ?? [])].filter(([one]) => one !== fileId)))
      } catch (error) {
        last = knowledgeProblem(error)
      }
    })
    if (last === null) return onDecided(count, files.length - count)
    setProblem(last)
    setWork(null)
  }

  return (
    <SettingsDialog
      name="personal-data-all"
      title={t('specs.knowledge.adding.decide.title', { count: files.length })}
      description={<p>{t('specs.knowledge.adding.decide.found', { found: foundWords(t, total, locale) })}</p>}
      wide="lg"
      scrollBody
      busy={isBusy}
      onClose={onClose}
      onSubmit={() => void decide()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={isBusy}>{t('specs.knowledge.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={isBusy || how === null || possible(how) === 0} data-knowledge-decide-all="">
            {work ? t('specs.knowledge.adding.decide.working', { now: formatNumber(work.done), count: work.of }) : t('specs.knowledge.adding.decide.go', { count: how === null ? files.length : possible(how) })}
          </PrimaryButton>
        </>
      }
    >
      {data === null ? (
        <LoadingStatus>{t('specs.knowledge.loading')}</LoadingStatus>
      ) : (
        <fieldset className="flex min-w-0 flex-col gap-2" disabled={isBusy}>
          <legend className="sr-only">{t('specs.knowledge.adding.decide.legend')}</legend>
          {HOW.map((one) => {
            const can = possible(one)
            return (
              <label key={one} className={`flex min-h-11 items-start gap-3 rounded-md border border-border p-3 text-label-sm ${can === 0 ? 'opacity-60' : ''}`}>
                <input type="radio" name={`${id}-how`} className="mt-0.5 size-4 shrink-0" checked={how === one} disabled={can === 0} onChange={() => setHow(one)} data-knowledge-decide-how={one} />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="font-medium">{t(`specs.knowledge.adding.decide.how.${one}`)}</span>
                  <span className="text-foreground/70">{t(`specs.knowledge.adding.decide.what.${one}`)}</span>
                  {can < files.length && <span data-knowledge-decide-left={files.length - can}>{can === 0 ? t('specs.knowledge.adding.decide.canNone') : t('specs.knowledge.adding.decide.left', { count: files.length - can })}</span>}
                </span>
              </label>
            )
          })}
        </fieldset>
      )}
      {how === 'keep' && (
        <TextField
          id={`${id}-reason`}
          label={t('specs.personalData.reason.label')}
          hint={t('specs.personalData.reason.hint')}
          value={reason}
          maxLength={PERSONAL_DATA_REASON_MAX_CHARS}
          onChange={(e) => {
            setMissing(false)
            setReason(e.target.value)
          }}
          error={isMissing ? t('specs.personalData.errors.reason') : null}
          disabled={isBusy}
          required
          data-knowledge-decide-reason=""
        />
      )}
      {problem && <Notice>{t(problem.key, problem.values)}</Notice>}
    </SettingsDialog>
  )
}
