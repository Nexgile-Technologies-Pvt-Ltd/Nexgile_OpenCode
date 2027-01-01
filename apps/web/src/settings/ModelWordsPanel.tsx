/**
 * CWK-7: "Models for hard and for simple work", a section of `/o/<slug>/settings/ai`: which model stands behind **Recommended**,
 * **Strong** and **Quick**. It is the one place where a model is called by its name; everywhere else a person chooses a word.
 *
 * - Every member reads it (`ai.modelWords.get`); owners and admins change it (`ai.modelWords.put`, `org.update`, audited as
 *   `ai_model_words.updated`).
 * - Nobody chose yet: the form begins with a start that the platform worked out from the models on offer. Nothing changes before it is saved.
 * - A model that is no longer offered stays in the form with the one that does its work meanwhile.
 * - **Take back** stores nothing chosen: everything runs as it did before there were words.
 * - Two admins at once: the second is told, reads the other's choice, and keeps what they changed themselves.
 */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCircle2, Scale } from 'lucide-react'
import { MODEL_WORDS, type ModelsBehindWords, type ModelWord, type OrgModelWords } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { useCurrentOrg } from '../shell/OrgRoute'
import { platform } from '../shell/platform'
import { MODEL_WORD_NAMES } from '../specs/model-words/model-words'
import { aiProblem, type AiProblem } from './ai-settings-org-model'
import { LoadFailed } from './components/LoadFailed'
import { ProblemNotice } from './components/ProblemNotice'
import { SettingsCard } from './components/SettingsCard'
import { SettingsLoading } from './components/SettingsLoading'
import { formOf, groupsOf, isOffered, isToSave, mergedForm, modelOfValue, refusedWords, valueOf } from './model-words-model'
import { reportSettingsProblem } from './settings-crash'

const HINTS: Readonly<Record<ModelWord, string>> = {
  recommended: 'web.settings.ai.words.recommendedHint',
  strong: 'web.settings.ai.words.strongHint',
  quick: 'web.settings.ai.words.quickHint',
}

export interface ModelWordsViewProps {
  stored: OrgModelWords
  form: ModelsBehindWords | null
  busy: boolean
  /** What was stored since the page opened. */
  done: 'saved' | 'takenBack' | null
  problem: AiProblem | null
  /** The words that the platform refused: their model is no longer offered. */
  refused: readonly ModelWord[]
  onChange(form: ModelsBehindWords): void
  onSave(models: ModelsBehindWords | null): void
  onReload(): void
}

/** The section once read (tested on its own: `model-words.test.tsx`). */
export function ModelWordsView({ stored, form, busy, done, problem, refused, onChange, onSave, onReload }: ModelWordsViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const groups = groupsOf(stored.models)
  const connectionName = (slug: string) => groups.find(group => group.connection === slug)?.name ?? slug
  const help = <p className="text-label-sm leading-relaxed text-secondary">{t('web.settings.ai.words.help')}</p>
  if (stored.models.length === 0 || !form) {
    return (
      <div className="flex flex-col gap-3" data-model-words="none">
        {help}
        <p className="text-label-sm">{t('web.settings.ai.words.noModels')}</p>
      </div>
    )
  }
  const isOne = stored.models.length === 1
  const state = isOne ? 'one' : stored.chosen ? 'chosen' : 'open'
  /** What does the work of a word whose model is gone. */
  const insteadOf = (word: ModelWord) => {
    if (!stored.gone.includes(word) || !stored.chosen || valueOf(form[word]) !== valueOf(stored.chosen[word])) return null
    const now = stored.standIns[word]
    return <p id={`${id}-${word}-gone`} className="text-label-sm text-destructive" data-model-word-gone={word}>{now ? t('web.settings.ai.words.gone', { model: now.model }) : t('web.settings.ai.words.goneNone')}</p>
  }
  if (isOne || !stored.mayChange) {
    return (
      <div className="flex flex-col gap-4" data-model-words={state}>
        {help}
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-label-sm sm:grid-cols-[minmax(0,16rem)_1fr]">
          {MODEL_WORDS.map(word => (
            <div key={word} className="contents">
              <dt><span className="font-medium">{t(MODEL_WORD_NAMES[word])}</span></dt>
              <dd className="min-w-0">
                <span className="break-all" data-model-word={word}>{t('web.settings.ai.words.modelOf', { model: form[word].model, connection: connectionName(form[word].connection) })}</span>
                {insteadOf(word)}
              </dd>
            </div>
          ))}
        </dl>
        <p className="text-label-sm text-secondary" data-model-words-note="">
          {isOne ? t('web.settings.ai.words.one') : t(stored.chosen ? 'web.settings.ai.words.readOnly' : 'web.settings.ai.words.readOnlyOpen')}
        </p>
      </div>
    )
  }
  const toSave = isToSave(form, stored)
  return (
    <form
      noValidate
      aria-labelledby="settings-ai-model-words"
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (!busy && toSave) onSave(form)
      }}
      data-model-words={state}
    >
      {help}
      {problem?.conflict && (
        <div role="alert" className="flex flex-col gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-label-sm text-destructive" data-model-words-conflict="">
          <span>{t('web.settings.ai.changedElsewhere')}</span>
          <div><SecondaryButton onClick={onReload} disabled={busy}>{t('web.settings.ai.reload')}</SecondaryButton></div>
        </div>
      )}
      {!stored.chosen && <p className="rounded-md border border-border bg-sunken px-3 py-2 text-label-sm" data-model-words-start="">{t('web.settings.ai.words.start')}</p>}
      <div className="grid gap-4 border-t border-border pt-4 xl:grid-cols-3">
        {MODEL_WORDS.map((word) => {
          const value = valueOf(form[word])
          const lost = !isOffered(form[word], stored.models)
          const isRefused = refused.includes(word)
          const note = insteadOf(word)
          return (
            <div key={word} className="flex min-w-0 flex-col gap-1.5" data-model-word-row={word}>
              <label htmlFor={`${id}-${word}`} className="text-label-sm font-medium">{t(MODEL_WORD_NAMES[word])}</label>
              <select
                id={`${id}-${word}`}
                value={value}
                disabled={busy}
                aria-invalid={isRefused || undefined}
                aria-describedby={[`${id}-${word}-hint`, ...(note ? [`${id}-${word}-gone`] : []), ...(isRefused ? [`${id}-${word}-refused`] : [])].join(' ')}
                onChange={event => onChange({ ...form, [word]: modelOfValue(event.target.value) })}
                className={`h-9 w-full min-w-0 rounded-md border bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${isRefused || lost ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}
                data-model-word={word}
              >
                {lost && <option value={value}>{t('web.settings.ai.words.notOfferedOption', { model: form[word].model })}</option>}
                {groups.map(group => (
                  <optgroup key={group.connection} label={group.name}>
                    {group.models.map(model => <option key={model} value={valueOf({ connection: group.connection, model })}>{model}</option>)}
                  </optgroup>
                ))}
              </select>
              <p id={`${id}-${word}-hint`} className="text-label-sm text-tertiary">{t(HINTS[word])}</p>
              {note}
              {isRefused && <p id={`${id}-${word}-refused`} className="text-label-sm text-destructive">{t('web.settings.ai.words.notOffered')}</p>}
            </div>
          )
        })}
      </div>
      <p role="status" data-press-result="" className="flex items-center gap-2 text-label-sm text-secondary empty:hidden" data-model-words-done={done ?? undefined}>
        {done && (done === 'takenBack' || !toSave) && (
          <>
            <CheckCircle2 aria-hidden="true" className="size-4 shrink-0 text-success" />
            {t(done === 'saved' ? 'web.settings.ai.words.saved' : 'web.settings.ai.words.takenBack')}
          </>
        )}
      </p>
      {problem && !problem.conflict && refused.length === 0 && <ProblemNotice problem={problem} />}
      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
        <PrimaryButton type="submit" className="min-h-9" disabled={busy || !toSave} aria-disabled={busy || !toSave} data-model-words-save="">
          {busy ? t('web.settings.ai.saving') : t(stored.chosen ? 'web.settings.ai.save' : 'web.settings.ai.words.use')}
        </PrimaryButton>
        {stored.chosen && <SecondaryButton className="min-h-9" disabled={busy} onClick={() => onSave(null)} data-model-words-take-back="">{t('web.settings.ai.words.takeBack')}</SecondaryButton>}
        <span className="text-label-sm text-foreground/70">{t(stored.chosen ? 'web.settings.ai.words.takeBackHint' : 'web.settings.ai.words.useHint')}</span>
      </div>
    </form>
  )
}

/** `reads`: the connections or the policy changed, so other models may be on offer. */
export function ModelWordsPanel({ reads }: { reads: number }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const [now, setNow] = useState<{ stored: OrgModelWords; form: ModelsBehindWords | null } | null>(null)
  const [failed, setFailed] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<ModelWordsViewProps['done']>(null)
  const [problem, setProblem] = useState<AiProblem | null>(null)
  const [refused, setRefused] = useState<readonly ModelWord[]>([])
  const [round, setRound] = useState(0)

  useEffect(() => {
    let current = true
    setFailed(null)
    platform.call('ai.modelWords.get', { params: { orgId } }).then(
      (stored) => { if (current) setNow(before => ({ stored, form: before ? mergedForm(before.form, before.stored, stored) : formOf(stored) })) },
      (error: unknown) => { if (current) setFailed(error) },
    )
    return () => { current = false }
  }, [orgId, reads, round])

  async function save(models: ModelsBehindWords | null) {
    if (!now) return
    setBusy(true)
    setProblem(null)
    setRefused([])
    try {
      const stored = await platform.call('ai.modelWords.put', { params: { orgId }, body: { expectedVersion: now.stored.version, models } })
      setNow({ stored, form: formOf(stored) })
      setDone(models ? 'saved' : 'takenBack')
    } catch (error) {
      const found = aiProblem(error)
      const words = refusedWords(error)
      if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'ai')
      setRefused(words)
      setProblem(found)
      // what is on offer is not what this page read
      if (words.length > 0) setRound(n => n + 1)
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingsCard icon={Scale} id="settings-ai-model-words" title={t('web.settings.ai.words.title')}>
      {failed !== null && <LoadFailed error={failed} onRetry={() => setRound(n => n + 1)} />}
      {failed === null && !now && <SettingsLoading />}
      {failed === null && now && (
        <ModelWordsView
          stored={now.stored}
          form={now.form}
          busy={busy}
          done={done}
          problem={problem}
          refused={refused}
          onChange={(form) => {
            setNow({ ...now, form })
            setDone(null)
            setRefused([])
            if (problem && !problem.conflict) setProblem(null)
          }}
          onSave={models => void save(models)}
          onReload={() => {
            setProblem(null)
            setRound(n => n + 1)
          }}
        />
      )}
    </SettingsCard>
  )
}
