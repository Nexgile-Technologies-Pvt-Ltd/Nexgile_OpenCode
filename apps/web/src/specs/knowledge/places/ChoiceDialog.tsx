/**
 * The dialog of what is copied from a connected system (SRC-3.2, #899), in three steps: **where from** (`PlacePicker`),
 * **what of it** (its name here and `FiltersFields`), and **what was found** (`CountResult`). Nothing is copied before the
 * person read the numbers of the third step and pressed **Start copying**.
 *
 * It opens at the first step for a new source, at the third for one whose count runs or waits, and at the second to change
 * what is copied of a source: its files are counted again, and until the new numbers are confirmed nothing changes.
 *
 * The count runs on the server. The dialog reads it every two seconds and may be closed meanwhile; the source's row under
 * **Connected sources** goes on telling it. At each step the focus is on the step's heading, and how the count ended is
 * read out. A button never becomes another one under the focus of a person who is about to press it.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, type KnowledgeSource, type KnowledgeSourceChoice, type PlatformClient } from '@nexgile/platform-client'
import { DangerButton, PrimaryButton, SecondaryButton, TextField } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { usePeriodicRefresh } from '../../../settings/components/use-periodic-refresh'
import { SkeletonRows, SpecsProblemNotice } from '../../components/parts'
import { runErrorKey, SOURCES_REFRESH_MS } from '../sources-model'
import { CountResult } from './CountResult'
import { FiltersFields } from './FiltersFields'
import { COUNT_REFRESH_MS, countSentence, EVERYTHING, filtersOf, formOf, formProblems, placeProblem, suggestedName, type FiltersForm, type FormProblems, type PlaceProblem } from './places-model'
import { PlacePicker, type PickedPlace } from './PlacePicker'

export interface ChoiceDialogProps {
  orgId: string
  orgSlug: string
  /** Where the files go: a project, or null for the organisation's own files. */
  projectId: string | null
  /** The source to look at or to change; null for a new one. */
  source: Pick<KnowledgeSource, 'id' | 'name'> | null
  /** Open the form of what is copied, also when a count waits. */
  edit?: boolean
  client: Pick<PlatformClient, 'call'>
  /** A source was made, counted anew or started: its row shows it as it is now. */
  onChanged(source: KnowledgeSource, what: 'counting' | 'started'): void
  /** A source that was never started is gone, or the change of one was dropped. */
  onDiscarded(sourceId: string, gone: boolean): void
  onClose(): void
}

interface Chosen {
  connectionId: string | null
  placeId: string | null
  names: readonly string[]
}

type Step = { at: 'reading' } | { at: 'unread'; problem: PlaceProblem } | { at: 'place' } | { at: 'filters'; place: Chosen; choice: KnowledgeSourceChoice | null } | { at: 'count'; choice: KnowledgeSourceChoice }

const placeOf = (choice: KnowledgeSourceChoice): Chosen => ({ connectionId: choice.connectionId, placeId: choice.place.id, names: choice.place.names })
/** Nobody has started it yet: it goes when the person discards it. */
const isNew = (choice: KnowledgeSourceChoice): boolean => choice.source.state === 'preview'

export function ChoiceDialog({ orgId, orgSlug, projectId, source, edit = false, client, onChanged, onDiscarded, onClose }: ChoiceDialogProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const [step, setStep] = useState<Step>(source ? { at: 'reading' } : { at: 'place' })
  const [name, setName] = useState('')
  const [form, setForm] = useState<FiltersForm>(EVERYTHING)
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState<null | 'count' | 'start' | 'discard'>(null)
  const [problem, setProblem] = useState<PlaceProblem | null>(null)
  const [said, setSaid] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const running = useRef(false)
  /** Answers to a question that was asked before the last change are not shown. */
  const turn = useRef(0)
  const now = Date.now()

  const show = useCallback((next: Step) => {
    turn.current += 1
    setProblem(null)
    setStep(next)
  }, [])

  const open = useCallback(
    (choice: KnowledgeSourceChoice, change: boolean) => {
      if (choice.count && !change) return show({ at: 'count', choice })
      setForm(formOf(choice.count?.filters ?? choice.filters))
      setChecked(false)
      show({ at: 'filters', place: placeOf(choice), choice })
    },
    [show],
  )

  const sourceId = source?.id ?? null
  const read = useCallback(async () => {
    if (!sourceId) return
    const mine = ++turn.current
    setStep({ at: 'reading' })
    try {
      const { choice } = await client.call('specs.knowledgePlaces.get', { params: { orgId, sourceId } })
      if (mine === turn.current) open(choice, edit)
    } catch (error) {
      if (mine === turn.current) setStep({ at: 'unread', problem: placeProblem(error) })
    }
  }, [client, orgId, sourceId, edit, open])
  useEffect(() => {
    void read()
    return () => {
      turn.current += 1
    }
  }, [read])

  // The focus follows the step, and comes back when the button it was on is gone
  const key = step.at === 'count' ? `count:${step.choice.count?.state ?? 'none'}` : step.at
  const before = useRef<string | null>(null)
  useEffect(() => {
    const at = key.split(':')[0]
    const was = before.current?.split(':')[0]
    before.current = key
    if (was === undefined) return
    if (at !== was || !document.activeElement || document.activeElement === document.body) heading.current?.focus()
  }, [key])

  // ── the count, while it runs ───────────────────────────────────────────────

  const count = step.at === 'count' ? step.choice.count : null
  const refresh = useCallback(async () => {
    if (step.at !== 'count' || running.current) return
    const mine = turn.current
    const was = step.choice.count?.state
    try {
      const { choice } = await client.call('specs.knowledgePlaces.get', { params: { orgId, sourceId: step.choice.source.id } })
      if (mine !== turn.current) return
      setStep({ at: 'count', choice })
      setProblem((p) => (p?.retryable ? null : p))
      if (was !== 'counting' || !choice.count) return
      if (choice.count.state === 'counted' && choice.count.numbers) setSaid(countSentence(choice.count.numbers, t, locale))
      else if (choice.count.state === 'failed') setSaid(t(runErrorKey(choice.count.errorCode)))
    } catch (error) {
      if (mine === turn.current) setProblem(placeProblem(error))
    }
  }, [client, orgId, step, t, locale])
  usePeriodicRefresh(() => void refresh(), count?.state === 'counting' ? COUNT_REFRESH_MS : SOURCES_REFRESH_MS)

  // ── what the person does ───────────────────────────────────────────────────

  async function act<T>(what: NonNullable<typeof busy>, call: () => Promise<T>, done: (answer: T) => void) {
    if (running.current) return
    running.current = true
    turn.current += 1
    setBusy(what)
    setProblem(null)
    try {
      done(await call())
    } catch (error) {
      const found = placeProblem(error)
      setProblem(found)
      if (found.about === 'name') document.getElementById(`${id}-name`)?.focus()
      // The numbers are not the ones that were read: the new ones are shown
      if (step.at === 'count' && found.key === 'specs.knowledge.places.errors.countChanged') {
        running.current = false
        void refresh()
      }
    } finally {
      running.current = false
      setBusy(null)
    }
  }

  function pick({ connection, trail }: PickedPlace) {
    const names = trail.map((place) => place.name)
    const chosen = trail[trail.length - 1]
    if (!chosen) return
    setName(suggestedName(names))
    setForm(EVERYTHING)
    setChecked(false)
    show({ at: 'filters', place: { connectionId: connection.id, placeId: chosen.id, names }, choice: null })
  }

  const problems: FormProblems = step.at === 'filters' ? formProblems(form, step.choice ? null : name, now) : {}
  function startCount() {
    if (step.at !== 'filters') return
    setChecked(true)
    const wrong = (['name', 'types', 'since'] as const).find((field) => problems[field])
    if (wrong) return document.getElementById(`${id}-${wrong}`)?.focus()
    const { place, choice } = step
    const filters = filtersOf(form)
    void act(
      'count',
      () =>
        choice
          ? client.call('specs.knowledgePlaces.change', { params: { orgId, sourceId: choice.source.id }, body: { filters } })
          : client.call('specs.knowledgePlaces.connect', { params: { orgId, connectionId: place.connectionId! }, body: { projectId, placeId: place.placeId!, name: name.trim(), filters } }, { idempotencyKey: createIdempotencyKey() }),
      ({ choice: next }) => {
        onChanged(next.source, 'counting')
        setSaid('')
        show({ at: 'count', choice: next })
      },
    )
  }

  function start() {
    if (step.at !== 'count' || !count) return
    const { source: at } = step.choice
    void act(
      'start',
      () => client.call('specs.knowledgePlaces.confirm', { params: { orgId, sourceId: at.id }, body: { countId: count.id } }),
      ({ choice }) => {
        onChanged(choice.source, 'started')
        onClose()
      },
    )
  }

  /** `again`: the person chooses another place then. */
  function discard(again: boolean) {
    if (step.at !== 'count') return
    const { choice } = step
    void act(
      'discard',
      () => client.call('specs.knowledgePlaces.cancel', { params: { orgId, sourceId: choice.source.id } }),
      () => {
        onDiscarded(choice.source.id, isNew(choice))
        if (again) show({ at: 'place' })
        else onClose()
      },
    )
  }

  // ── what is shown ──────────────────────────────────────────────────────────

  const title = step.at === 'filters' && !step.choice ? null : step.at === 'count' ? step.choice.source.name : step.at === 'place' ? null : (source?.name ?? null)
  const path = step.at === 'filters' ? step.place.names : step.at === 'count' ? step.choice.place.names : []
  const headingKey = { reading: 'specs.knowledge.places.step.filters', unread: 'specs.knowledge.places.step.filters', place: 'specs.knowledge.places.step.place', filters: 'specs.knowledge.places.step.filters', count: count?.state === 'counting' ? 'specs.knowledge.places.step.counting' : 'specs.knowledge.places.step.count' }[step.at]
  const shownProblem = problem && problem.about !== 'name' ? problem : null
  const canStart = count?.state === 'counted' && count.over.length === 0 && count.numbers !== null

  return (
    <SettingsDialog
      name="knowledge-choice"
      wide="lg"
      scrollBody
      title={title ? t('specs.knowledge.places.titleOf', { source: title }) : t('specs.knowledge.places.title')}
      busy={busy !== null}
      onClose={onClose}
      onSubmit={startCount}
      actions={
        <>
          <SecondaryButton key="close" onClick={onClose} disabled={busy !== null} data-choice-close="">
            {t(step.at === 'count' || step.at === 'unread' ? 'specs.knowledge.places.close' : 'specs.knowledge.cancel')}
          </SecondaryButton>
          {step.at === 'filters' && (
            <>
              {(!step.choice || step.choice.count) && (
                <SecondaryButton key="back" disabled={busy !== null} onClick={() => show(step.choice ? { at: 'count', choice: step.choice } : { at: 'place' })} data-choice-back="">
                  {t('specs.knowledge.places.back')}
                </SecondaryButton>
              )}
              <PrimaryButton key="count" type="submit" disabled={busy !== null} data-choice-count="">
                {t(busy === 'count' ? 'specs.knowledge.places.starting' : 'specs.knowledge.places.countFiles')}
              </PrimaryButton>
            </>
          )}
          {step.at === 'count' && count && (
            <>
              {isNew(step.choice) ? (
                <DangerButton key="discard" disabled={busy !== null} onClick={() => discard(false)} data-choice-discard="">
                  {t('specs.knowledge.places.discard')}
                </DangerButton>
              ) : (
                <SecondaryButton key="keep" disabled={busy !== null} onClick={() => discard(false)} data-choice-discard="">
                  {t('specs.knowledge.places.keepOld')}
                </SecondaryButton>
              )}
              <SecondaryButton key="change" disabled={busy !== null} onClick={() => open(step.choice, true)} data-choice-change="">
                {t('specs.knowledge.places.changeFilters')}
              </SecondaryButton>
              {canStart && (
                <PrimaryButton key="start" disabled={busy !== null} onClick={start} data-choice-start="">
                  {t(busy === 'start' ? 'specs.knowledge.places.starting' : isNew(step.choice) ? 'specs.knowledge.places.start' : 'specs.knowledge.places.startChange')}
                </PrimaryButton>
              )}
            </>
          )}
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-1">
        <h3 ref={heading} tabIndex={-1} className="rounded text-label font-semibold outline-none focus-visible:ring-2 focus-visible:ring-accent" data-choice-step={step.at}>
          {t(headingKey)}
        </h3>
        {path.length > 0 && <p className="text-label-sm text-foreground/70 wrap-anywhere" data-choice-path="">{path.join(' / ')}</p>}
        {step.at === 'place' && <p className="text-label-sm text-foreground/70">{t('specs.knowledge.places.placeHelp')}</p>}
      </div>
      <p role="status" aria-live="polite" className="sr-only" data-choice-said="">
        {said}
      </p>
      {step.at === 'reading' && <SkeletonRows rows={3} label={t('specs.knowledge.places.loading')} />}
      {step.at === 'unread' && <SpecsProblemNotice problem={step.problem} onRetry={step.problem.gone ? undefined : () => void read()} />}
      {step.at === 'place' && <PlacePicker orgId={orgId} orgSlug={orgSlug} client={client} onPick={pick} />}
      {step.at === 'filters' && (
        <>
          {!step.choice && (
            <TextField
              id={`${id}-name`}
              label={t('specs.knowledge.places.form.name')}
              hint={t('specs.knowledge.places.form.nameHint')}
              error={checked && problems.name ? t(problems.name.key, problems.name.values) : problem?.about === 'name' ? t(problem.key, problem.values) : null}
              value={name}
              disabled={busy !== null}
              autoComplete="off"
              onChange={(event) => {
                setName(event.target.value)
                if (problem?.about === 'name') setProblem(null)
              }}
              data-choice-name=""
            />
          )}
          <FiltersFields
            id={id}
            form={form}
            problems={checked ? problems : {}}
            busy={busy !== null}
            now={now}
            onChange={setForm}
            folders={step.place.connectionId && step.place.placeId ? { client, orgId, connectionId: step.place.connectionId, within: step.place.placeId } : null}
          />
          {step.choice && !isNew(step.choice) && <p className="text-label-sm text-foreground/70">{t('specs.knowledge.places.changeHelp')}</p>}
        </>
      )}
      {step.at === 'count' && count && <CountResult count={count} sourceName={step.choice.source.name} locale={locale} now={now} first={isNew(step.choice)} />}
      {step.at === 'count' && !count && (
        <p className="text-label-sm" data-place-count="answered">
          {t('specs.knowledge.places.count.answered')}
        </p>
      )}
      {step.at === 'count' && count && count.state !== 'counting' && isNew(step.choice) && (
        <div>
          <SecondaryButton className="min-h-9 !px-3 !text-label-sm" disabled={busy !== null} onClick={() => discard(true)} data-choice-other="">
            {t('specs.knowledge.places.otherPlace')}
          </SecondaryButton>
        </div>
      )}
      <SpecsProblemNotice problem={shownProblem} />
    </SettingsDialog>
  )
}
