/** One case, and the class that a person says is right (FLW-6). What the model said stands here only once it is marked. */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ClassifyStep } from '@nexgile/agent-spec/schema'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioClassCase } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { formatDateTime, formatNumber } from '../../format'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { LoadingRows } from '../../shell/LoadingState'
import { SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { Refused } from '../judges/parts'
import { useStep } from '../release/parts'
import { nameOr } from '../release/words'
import { useSentMark } from '../sent-mark'
import { useKept } from '../tests/use-kept'
import { numberWords } from '../words'
import { differs, isMarked, type StepName } from './steps'
import { classesProblem, classTitle } from './words'

interface MarkCaseProps {
  client: StudioClient
  params: { orgId: string; projectId: string } & StepName
  step: ClassifyStep
  one: StudioClassCase
  mayEdit: boolean
  /** Those that wait for a mark after this one. */
  nextOf: readonly string[]
  onNext(id: string): void
  onClose(isChanged: boolean): void
  /** The mark is saved, and no other case waits. */
  onMarked(): void
}

export function MarkCase({ client, params, step, one, mayEdit, nextOf, onNext, onClose, onMarked }: MarkCaseProps) {
  const { t } = useTranslation()
  const id = useId()
  const { orgId, projectId, workflow, step: name } = params
  const read = useCallback((signal: AbortSignal) => client.call('studio.classes.case', { params: { orgId, projectId, workflow, step: name, caseId: one.id } }, { signal }), [client, orgId, projectId, workflow, name, one.id])
  const { value, error, again } = useKept(read)
  const { busy, error: failed, run } = useStep(again, classesProblem)
  const shown = value?.case ?? one
  const mark = isMarked(step, shown) ? shown.class : null
  const [chosen, setChosen] = useState<string | null>(mark)
  // somebody else marked it meanwhile: their mark is what is there now
  const [seen, setSeen] = useState(mark)
  if (seen !== mark) {
    setSeen(mark)
    setChosen(mark)
  }
  const [isChanged, setIsChanged] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const first = useRef<HTMLHeadingElement>(null)
  // The case is read first, as soon as it is there. Whoever went on with the keys meanwhile stays where they are
  const start = useRef<Element | null>(null)
  useEffect(() => { start.current = document.activeElement }, [])
  const isThere = value !== null
  useEffect(() => { if (isThere && (document.activeElement === start.current || isFocusLost())) first.current?.focus() }, [isThere])
  const isWaiting = nextOf.length > 0
  const goOn = () => {
    if (isWaiting) onNext(nextOf[0]!)
    else onMarked()
  }
  const { onSend, error: refused } = useSentMark(mark, failed, goOn)
  const send = (next: string) => run('mark', async () => {
    // also when no answer comes: the list behind the dialog is read again
    setIsChanged(true)
    onSend(next)
    await client.call('studio.classes.mark', { params: { ...params, caseId: one.id }, body: { class: next, was: shown.class } })
    goOn()
  })
  const remove = () => run('delete', async () => {
    await client.call('studio.classes.delete', { params, body: { cases: [one.id] } })
    onClose(true)
  })
  const { said } = shown
  return (
    <SettingsDialog
      name="mark-case" wide="lg" scrollBody title={written(step.question ?? step.title)} busy={busy !== null} onClose={() => onClose(isChanged)}
      onSubmit={mayEdit && !isDeleting ? () => { if (chosen !== null && chosen !== mark) void send(chosen); else if (chosen !== null && isWaiting) onNext(nextOf[0]!) } : undefined}
      actions={isDeleting ? (
        <>
          <p className="me-auto min-w-0 text-label-sm">{t('studio.classes.mark.deleteAsk')}</p>
          <SecondaryButton onClick={() => setIsDeleting(false)} disabled={busy !== null}>{t('cloud.common.cancel')}</SecondaryButton>
          <DangerButton onClick={() => void remove()} disabled={busy !== null} data-delete-case="yes">{t('studio.classes.mark.delete')}</DangerButton>
        </>
      ) : (
        <>
          {mayEdit && <SecondaryButton onClick={() => setIsDeleting(true)} disabled={busy !== null} className="me-auto" data-delete-case="">{t('studio.classes.mark.delete')}</SecondaryButton>}
          <SecondaryButton onClick={() => onClose(isChanged)} disabled={busy !== null}>{t('common.close')}</SecondaryButton>
          {mayEdit && isWaiting && <SecondaryButton onClick={() => onNext(nextOf[0]!)} disabled={busy !== null} data-skip-case="">{t('studio.judges.mark.skip')}</SecondaryButton>}
          {mayEdit && <PrimaryButton type="submit" disabled={busy !== null || !value || chosen === null || (chosen === mark && !isWaiting)} data-save-mark="">{t(busy === 'mark' ? 'studio.classes.saving' : isWaiting ? 'studio.judges.mark.saveNext' : 'studio.judges.mark.save')}</PrimaryButton>}
        </>
      )}
    >
      <div className="flex min-w-0 flex-col gap-4" data-case-shown={one.id}>
        {error !== null && <Refused error={error} problemOf={classesProblem} />}
        {!value && error === null && <LoadingRows label={t('studio.classes.reading')} />}
        {value && (
          <>
            <section aria-labelledby={`${id}-case`} className="flex min-w-0 flex-col gap-1">
              <h3 ref={first} tabIndex={-1} id={`${id}-case`} className="text-label-sm font-medium outline-none">{t('studio.classes.mark.case')}</h3>
              <Looked id={`${id}-case`} of={value.of} />
            </section>
            {mayEdit && (
              <fieldset className="flex min-w-0 flex-col gap-1" disabled={busy !== null} data-class-choices="">
                <legend className="mb-1 text-label-sm font-medium">{t('studio.classes.right')}</legend>
                {step.classes.map((option) => (
                  <label key={option.id} className={`flex min-h-10 min-w-0 cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 ${chosen === option.id ? 'border-accent bg-accent-tint' : 'border-border'}`}>
                    <input type="radio" name={`${id}-class`} value={option.id} checked={chosen === option.id} onChange={() => setChosen(option.id)} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]" data-mark={option.id} />
                    <span dir="auto" className="min-w-0 wrap-anywhere"><span className="font-medium">{written(option.title)}</span> <span className="block text-label-sm text-secondary">{written(option.description)}</span></span>
                  </label>
                ))}
              </fieldset>
            )}
            {(!mayEdit || shown.class !== null) && (
              <p dir="auto" className={`wrap-anywhere ${mayEdit ? 'text-label-sm text-secondary' : ''}`} data-case-mark-shown="">
                {shown.class === null ? t('studio.judges.people.notMarked') : t('studio.classes.mark.by', { class: classTitle(step, shown.class), name: nameOr(t, shown.markedBy), time: shown.markedAt === null ? '' : formatDateTime(shown.markedAt) })}
                {shown.class !== null && mark === null && ` ${t('studio.classes.mark.gone')}`}
              </p>
            )}
            <SaidHere isResult>
              {said !== null && (
                <section aria-labelledby={`${id}-said`} className="flex min-w-0 flex-col gap-1 rounded-lg bg-sunken px-3 py-2" data-model-said={said.class ?? ''}>
                  <h3 id={`${id}-said`} className="text-label-sm font-medium">{t('studio.classes.mark.modelSaid')}{differs(shown) && ` ${t('studio.judges.mark.differs')}`}</h3>
                  <p dir="auto" className="font-semibold wrap-anywhere">{said.class === null || said.score === null ? t('studio.judges.people.noResult') : t('studio.classes.cases.said', { class: classTitle(step, said.class), score: numberWords(said.score) })}</p>
                  {value.reason && <p dir="auto" className="text-label-sm whitespace-pre-line wrap-anywhere">{written(value.reason)}</p>}
                </section>
              )}
            </SaidHere>
            {isWaiting && <p className="text-label-sm text-secondary">{t('studio.classes.mark.waiting', { count: nextOf.length, number: formatNumber(nextOf.length) })}</p>}
          </>
        )}
        <Refused error={refused} problemOf={classesProblem} />
      </div>
    </SettingsDialog>
  )
}

/** What the step looks at: a text as it is, and data with the names of its fields. */
function Looked({ id, of }: { id: string; of: unknown }) {
  return (
    <div tabIndex={0} role="group" aria-labelledby={id} dir="auto" className="max-h-72 min-w-0 overflow-y-auto rounded-lg bg-sunken px-3 py-2 whitespace-pre-wrap outline-none wrap-anywhere focus-visible:ring-2 focus-visible:ring-accent" data-case-of="">
      {typeof of === 'string' ? written(of) : written(JSON.stringify(of, null, 2))}
    </div>
  )
}
