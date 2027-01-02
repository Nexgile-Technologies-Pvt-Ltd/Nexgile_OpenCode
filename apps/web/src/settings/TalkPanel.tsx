/**
 * EVR-4: "Talk with the agent", a section of `/o/<slug>/settings/ai` (docs/cloud/talk-with-the-agent.md): who speaks the answers, and how many minutes each person
 * can talk in a day. Every member reads it (`talk.get`); owners and admins change it (`talk.put`, `org.update`, audited as `ai_talk.updated`).
 */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AudioLines, CheckCircle2 } from 'lucide-react'
import { type OrgDictationPlace, type OrgTalk, TALK_LIMITS } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton, TextField } from '../pages/page-parts'
import { wasMaybeDone } from '../shell/errors'
import { useSetFlag } from '../shell/flags'
import { useCurrentOrg } from '../shell/OrgRoute'
import { platform } from '../shell/platform'
import { aiProblem, type AiProblem } from './ai-settings-org-model'
import { ChoiceCards } from './components/ChoiceCards'
import { LoadFailed } from './components/LoadFailed'
import { ProblemNotice } from './components/ProblemNotice'
import { SettingsCard } from './components/SettingsCard'
import { SettingsGuide } from './components/SettingsGuide'
import { SettingsLoading } from './components/SettingsLoading'
import { reportSettingsProblem } from './settings-crash'

/** What stands in the form: the minutes as they are typed. */
export interface TalkChoice {
  place: OrgDictationPlace
  minutes: string
}
export const choiceOf = ({ place, minutesPerDay }: Pick<OrgTalk, 'place' | 'minutesPerDay'>): TalkChoice => ({ place, minutes: minutesPerDay === null ? '' : String(minutesPerDay) })
/** Null: no limit. Undefined: what was typed is no number of minutes. */
export function minutesOf(typed: string): number | null | undefined {
  const words = typed.trim()
  if (words === '') return null
  const minutes = /^\d{1,4}$/.test(words) ? Number(words) : 0
  return minutes >= 1 && minutes <= TALK_LIMITS.minutesMax ? minutes : undefined
}
const isSame = (a: TalkChoice, b: TalkChoice): boolean =>
  a.minutes.trim() === b.minutes && a.place.kind === b.place.kind && (a.place.kind !== 'connection' || (b.place.kind === 'connection' && a.place.connection === b.place.connection))

export interface TalkChoiceViewProps {
  stored: OrgTalk
  choice: TalkChoice
  busy: boolean
  isSaved: boolean
  problem: AiProblem | null
  onChange(choice: TalkChoice): void
  onSave(): void
  onReload(): void
}

/** The choice once read (tested on its own: `talk-panel.test.tsx`). */
export function TalkChoiceView({ stored, choice, busy, isSaved, problem, onChange, onSave, onReload }: TalkChoiceViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const { voices, isGone, mayChange } = stored
  const nameOf = (slug: string) => voices.find(({ connection }) => connection === slug)?.name ?? slug
  const gone = isGone && <p role="alert" className="text-label-sm text-destructive" data-talk-gone="">{t('web.settings.ai.talk.gone')}</p>
  const anyHint = voices.length > 0 ? t('web.settings.ai.talk.anyText', { names: voices.map(({ name }) => name).join(', ') }) : t('web.settings.ai.talk.anyNone')
  if (!mayChange) {
    const { place, minutesPerDay } = stored
    return (
      <div className="flex flex-col gap-2 text-label-sm" data-talk-place={place.kind}>
        <p className="font-medium">{place.kind === 'connection' ? t('web.settings.ai.talk.onlyAt', { name: nameOf(place.connection) }) : t(place.kind === 'any' ? 'web.settings.ai.talk.any' : 'web.settings.ai.talk.browser')}</p>
        {place.kind === 'any' && <p className="text-secondary">{anyHint}</p>}
        {gone}
        <p>{minutesPerDay === null ? t('web.settings.ai.talk.noLimit') : t('web.settings.ai.talk.limit', { count: minutesPerDay })}</p>
        <p className="text-secondary">{t('web.settings.ai.talk.readOnly')}</p>
      </div>
    )
  }
  const { place } = choice
  const isChanged = !isSame(choice, choiceOf(stored))
  const isListed = place.kind !== 'connection' || voices.some(({ connection }) => connection === place.connection)
  const isNumber = minutesOf(choice.minutes) !== undefined
  const first = voices[0]?.connection
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (!busy && isChanged && isListed && isNumber) onSave()
      }}
      data-talk-place={place.kind}
    >
      {problem?.conflict && (
        <div role="alert" className="flex flex-col gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-label-sm text-destructive" data-talk-conflict="">
          <span>{t('web.settings.ai.changedElsewhere')}</span>
          <div><SecondaryButton onClick={onReload} disabled={busy}>{t('web.settings.ai.reload')}</SecondaryButton></div>
        </div>
      )}
      {gone}
      <div className="@container flex flex-col gap-3">
        <h3 id={`${id}-who`} className="text-label-sm font-medium">{t('web.settings.ai.talk.who')}</h3>
        <ChoiceCards
          labelledBy={`${id}-who`}
          name="talk"
          value={place.kind}
          disabled={busy}
          choices={[
            { value: 'any', name: t('web.settings.ai.talk.any'), hint: anyHint },
            ...(first || place.kind === 'connection' ? [{ value: 'connection' as const, name: t('web.settings.ai.talk.connection'), hint: t('web.settings.ai.talk.connectionText') }] : []),
            { value: 'browser', name: t('web.settings.ai.talk.browser'), hint: t('web.settings.ai.talk.browserText') },
          ]}
          onPick={(kind) => onChange({ ...choice, place: kind === 'connection' ? { kind, connection: stored.place.kind === 'connection' ? stored.place.connection : first! } : { kind } })}
        />
      </div>
      {place.kind === 'connection' && (
        <div className="flex max-w-sm flex-col gap-1.5">
          <label htmlFor={`${id}-which`} className="text-label-sm font-medium">{t('web.settings.ai.dictation.which')}</label>
          <select
            id={`${id}-which`}
            value={place.connection}
            disabled={busy}
            onChange={(event) => onChange({ ...choice, place: { kind: 'connection', connection: event.target.value } })}
            className="h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
            data-talk-connection=""
          >
            {!isListed && <option value={place.connection}>{t('web.settings.ai.dictation.goneOption', { name: place.connection })}</option>}
            {voices.map(({ connection, name, model }) => <option key={connection} value={connection}>{t('web.settings.ai.dictation.option', { name, model })}</option>)}
          </select>
        </div>
      )}
      <div className="max-w-sm">
        <TextField
          id={`${id}-minutes`} label={t('web.settings.ai.talk.minutes')} value={choice.minutes} inputMode="numeric" disabled={busy} maxLength={6} hint={t('web.settings.ai.talk.minutesText')}
          error={isNumber ? undefined : t('web.settings.ai.talk.minutesWrong')} onChange={(event) => onChange({ ...choice, minutes: event.target.value })} data-talk-minutes=""
        />
      </div>
      {problem && !problem.conflict && <ProblemNotice problem={problem} />}
      <div className="flex flex-wrap items-center gap-3">
        <PrimaryButton type="submit" disabled={busy || !isChanged || !isListed || !isNumber}>{t('common.save')}</PrimaryButton>
        <p role="status" data-press-result="" className="flex items-center gap-2 text-label-sm text-secondary empty:hidden" data-talk-saved={isSaved && !isChanged ? '' : undefined}>
          {isSaved && !isChanged && <><CheckCircle2 aria-hidden="true" className="size-4 shrink-0 text-success" />{t('web.settings.ai.talk.saved')}</>}
        </p>
      </div>
    </form>
  )
}

/** `reads`: the connections changed, so others may have a voice. */
export function TalkPanel({ reads }: { reads: number }) {
  const { orgId } = useCurrentOrg()
  return useSetFlag('cloud.voice_talk', orgId) ? <TalkCard key={orgId} orgId={orgId} reads={reads} /> : null
}

function TalkCard({ orgId, reads }: { orgId: string; reads: number }) {
  const { t } = useTranslation()
  const [now, setNow] = useState<{ stored: OrgTalk; choice: TalkChoice } | null>(null)
  const [failed, setFailed] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const [isSaved, setIsSaved] = useState(false)
  const [problem, setProblem] = useState<AiProblem | null>(null)
  const [round, setRound] = useState(0)

  useEffect(() => {
    let current = true
    setFailed(null)
    platform.call('talk.get', { params: { orgId } }).then(
      // What this person changed and did not save stays
      (stored) => { if (current) setNow((before) => ({ stored, choice: before && !isSame(before.choice, choiceOf(before.stored)) ? before.choice : choiceOf(stored) })) },
      (error: unknown) => { if (current) setFailed(error) },
    )
    return () => { current = false }
  }, [orgId, reads, round])

  async function save() {
    const minutesPerDay = now && minutesOf(now.choice.minutes)
    if (!now || minutesPerDay === undefined) return
    setBusy(true)
    setProblem(null)
    try {
      const stored = await platform.call('talk.put', { params: { orgId }, body: { expectedVersion: now.stored.version, place: now.choice.place, minutesPerDay } })
      setNow({ stored, choice: choiceOf(stored) })
      setIsSaved(true)
    } catch (error) {
      // nobody answered: it may be stored all the same
      const there = wasMaybeDone(error) ? await platform.call('talk.get', { params: { orgId } }).catch(() => null) : null
      if (there && isSame(now.choice, choiceOf(there))) {
        setNow({ stored: there, choice: choiceOf(there) })
        setIsSaved(true)
        return
      }
      const found = aiProblem(error)
      if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'ai')
      setProblem(found)
      if (!found.conflict) setRound((n) => n + 1)
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingsCard icon={AudioLines} id="settings-ai-talk" title={t('web.settings.ai.talk.title')}>
      <p className="text-label-sm leading-relaxed text-secondary">{t('web.settings.ai.talk.about')} {t('web.settings.ai.talk.heard')} <SettingsGuide guide="phone-voice-languages" section="talking-with-the-agent" /></p>
      {failed !== null && <LoadFailed error={failed} onRetry={() => setRound((n) => n + 1)} />}
      {failed === null && !now && <SettingsLoading />}
      {failed === null && now && (
        <TalkChoiceView
          stored={now.stored}
          choice={now.choice}
          busy={busy}
          isSaved={isSaved}
          problem={problem}
          onChange={(choice) => {
            setNow({ ...now, choice })
            setIsSaved(false)
            if (problem && !problem.conflict) setProblem(null)
          }}
          onSave={() => void save()}
          onReload={() => {
            setProblem(null)
            setNow(null)
            setRound((n) => n + 1)
          }}
        />
      )}
    </SettingsCard>
  )
}
