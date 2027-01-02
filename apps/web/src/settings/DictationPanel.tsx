/**
 * EVR-3: "Dictation", a section of `/o/<slug>/settings/ai`: where speech is turned into text (docs/cloud/dictation.md). Every member reads it
 * (`ai.dictation.get`); owners and admins change it (`ai.dictation.put`, `org.update`, audited as `ai_dictation.updated`). A model that this browser keeps
 * for the browser way is removed here, by whoever sits at the computer.
 */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCircle2, Mic } from 'lucide-react'
import type { OrgDictation, OrgDictationPlace } from '@nexgile/platform-client'
import { DICTATION_MODELS, dictationModelBytes, type DictationDevice } from '@nexgile/shared/dictation'
import { isModelHere, removeModels } from '@/dictation/model-store'
import { PrimaryButton, SecondaryButton } from '../pages/page-parts'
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

const isSame = (a: OrgDictationPlace, b: OrgDictationPlace): boolean => a.kind === b.kind && (a.kind !== 'connection' || (b.kind === 'connection' && a.connection === b.connection))

export interface DictationPlaceViewProps {
  stored: OrgDictation
  place: OrgDictationPlace
  busy: boolean
  isSaved: boolean
  problem: AiProblem | null
  onChange(place: OrgDictationPlace): void
  onSave(): void
  onReload(): void
}

/** The choice once read (tested on its own: `dictation-panel.test.tsx`). */
export function DictationPlaceView({ stored, place, busy, isSaved, problem, onChange, onSave, onReload }: DictationPlaceViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const { connections, isGone, mayChange } = stored
  const nameOf = (slug: string) => connections.find(({ connection }) => connection === slug)?.name ?? slug
  const gone = isGone && <p role="alert" className="text-label-sm text-destructive" data-dictation-gone="">{t('web.settings.ai.dictation.gone')}</p>
  const none = connections.length === 0 && place.kind !== 'browser' && !isGone && <p className="text-label-sm text-secondary" data-dictation-none="">{t('web.settings.ai.dictation.none')}</p>
  if (!mayChange) {
    const now = stored.place
    return (
      <div className="flex flex-col gap-2 text-label-sm" data-dictation-place={now.kind}>
        <p className="font-medium">{now.kind === 'connection' ? t('web.settings.ai.dictation.onlyAt', { name: nameOf(now.connection) }) : t(now.kind === 'any' ? 'web.settings.ai.dictation.any' : 'web.settings.ai.dictation.browser')}</p>
        {gone}
        {none}
        <p className="text-secondary">{t('web.settings.ai.dictation.readOnly')}</p>
      </div>
    )
  }
  const first = connections[0]?.connection
  const isChanged = !isSame(place, stored.place)
  const isListed = place.kind !== 'connection' || connections.some(({ connection }) => connection === place.connection)
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (!busy && isChanged && isListed) onSave()
      }}
      data-dictation-place={place.kind}
    >
      {problem?.conflict && (
        <div role="alert" className="flex flex-col gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-label-sm text-destructive" data-dictation-conflict="">
          <span>{t('web.settings.ai.changedElsewhere')}</span>
          <div><SecondaryButton onClick={onReload} disabled={busy}>{t('web.settings.ai.reload')}</SecondaryButton></div>
        </div>
      )}
      {gone}
      <div className="@container flex flex-col gap-3">
        <h3 id={`${id}-where`} className="text-label-sm font-medium">{t('web.settings.ai.dictation.question')}</h3>
        <ChoiceCards
          labelledBy={`${id}-where`}
          name="dictation"
          value={place.kind}
          disabled={busy}
          choices={[
            { value: 'any', name: t('web.settings.ai.dictation.any'), hint: t('web.settings.ai.dictation.anyHint') },
            ...(first || place.kind === 'connection' ? [{ value: 'connection' as const, name: t('web.settings.ai.dictation.connection'), hint: t('web.settings.ai.dictation.connectionHint') }] : []),
            { value: 'browser', name: t('web.settings.ai.dictation.browser'), hint: t('web.settings.ai.dictation.browserHint') },
          ]}
          onPick={(kind) => onChange(kind === 'connection' ? { kind, connection: stored.place.kind === 'connection' ? stored.place.connection : first! } : { kind })}
        />
      </div>
      {none}
      {place.kind === 'connection' && (
        <div className="flex max-w-sm flex-col gap-1.5">
          <label htmlFor={`${id}-which`} className="text-label-sm font-medium">{t('web.settings.ai.dictation.which')}</label>
          <select
            id={`${id}-which`}
            value={place.connection}
            disabled={busy}
            onChange={(event) => onChange({ kind: 'connection', connection: event.target.value })}
            className="h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
            data-dictation-connection=""
          >
            {!isListed && <option value={place.connection}>{t('web.settings.ai.dictation.goneOption', { name: place.connection })}</option>}
            {connections.map(({ connection, name, model }) => <option key={connection} value={connection}>{t('web.settings.ai.dictation.option', { name, model })}</option>)}
          </select>
          {connections.some(({ connection, isEverywhere }) => connection === place.connection && !isEverywhere) && <p className="text-label-sm text-secondary" data-dictation-workspaces-only="">{t('web.settings.ai.dictation.workspacesOnly')}</p>}
        </div>
      )}
      {problem && !problem.conflict && <ProblemNotice problem={problem} />}
      <div className="flex flex-wrap items-center gap-3">
        <PrimaryButton type="submit" disabled={busy || !isChanged || !isListed}>{t('common.save')}</PrimaryButton>
        <p role="status" data-press-result="" className="flex items-center gap-2 text-label-sm text-secondary empty:hidden" data-dictation-saved={isSaved && !isChanged ? '' : undefined}>
          {isSaved && !isChanged && <><CheckCircle2 aria-hidden="true" className="size-4 shrink-0 text-success" />{t('web.settings.ai.dictation.saved')}</>}
        </p>
      </div>
    </form>
  )
}

const DEVICES: readonly DictationDevice[] = ['cpu', 'gpu']

/** What the browser way keeps on this computer. */
function ModelsHere() {
  const { t } = useTranslation()
  const [bytes, setBytes] = useState(0)
  const [isRemoved, setIsRemoved] = useState(false)
  useEffect(() => {
    let isGone = false
    void Promise.all(DICTATION_MODELS.flatMap((model) => DEVICES.map(async (device) => ((await isModelHere(model, device).catch(() => false)) ? dictationModelBytes(model, device) : 0))))
      .then((sizes) => { if (!isGone) setBytes(sizes.reduce((sum, size) => sum + size, 0)) })
    return () => { isGone = true }
  }, [])
  if (bytes === 0 && !isRemoved) return null
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border pt-4 text-label-sm" data-dictation-here={isRemoved ? 'removed' : 'kept'}>
      <p role="status" data-press-result="" className="min-w-0 flex-1 text-secondary">{isRemoved ? t('web.settings.ai.dictation.removed') : t('web.settings.ai.dictation.here', { size: Math.round(bytes / 1_000_000) })}</p>
      {!isRemoved && <SecondaryButton onClick={() => void removeModels().then(() => setIsRemoved(true))}>{t('web.settings.ai.dictation.remove')}</SecondaryButton>}
    </div>
  )
}

/** `reads`: the connections changed, so others may be able to listen. */
export function DictationPanel({ reads }: { reads: number }) {
  const { orgId } = useCurrentOrg()
  return useSetFlag('cloud.dictation_languages', orgId) ? <DictationCard key={orgId} orgId={orgId} reads={reads} /> : null
}

function DictationCard({ orgId, reads }: { orgId: string; reads: number }) {
  const { t } = useTranslation()
  const [now, setNow] = useState<{ stored: OrgDictation; place: OrgDictationPlace } | null>(null)
  const [failed, setFailed] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const [isSaved, setIsSaved] = useState(false)
  const [problem, setProblem] = useState<AiProblem | null>(null)
  const [round, setRound] = useState(0)

  useEffect(() => {
    let current = true
    setFailed(null)
    platform.call('ai.dictation.get', { params: { orgId } }).then(
      // What this person changed and did not save stays
      (stored) => { if (current) setNow((before) => ({ stored, place: before && !isSame(before.place, before.stored.place) ? before.place : stored.place })) },
      (error: unknown) => { if (current) setFailed(error) },
    )
    return () => { current = false }
  }, [orgId, reads, round])

  async function save() {
    if (!now) return
    setBusy(true)
    setProblem(null)
    try {
      const stored = await platform.call('ai.dictation.put', { params: { orgId }, body: { expectedVersion: now.stored.version, place: now.place } })
      setNow({ stored, place: stored.place })
      setIsSaved(true)
    } catch (error) {
      // nobody answered: it may be stored all the same
      const there = wasMaybeDone(error) ? await platform.call('ai.dictation.get', { params: { orgId } }).catch(() => null) : null
      if (there && isSame(now.place, there.place)) {
        setNow({ stored: there, place: there.place })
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
    <SettingsCard icon={Mic} id="settings-ai-dictation" title={t('web.settings.ai.dictation.title')}>
      <p className="text-label-sm leading-relaxed text-secondary">{t('web.settings.ai.dictation.help')} <SettingsGuide guide="phone-voice-languages" section="dictation" /></p>
      {failed !== null && <LoadFailed error={failed} onRetry={() => setRound((n) => n + 1)} />}
      {failed === null && !now && <SettingsLoading />}
      {failed === null && now && (
        <DictationPlaceView
          stored={now.stored}
          place={now.place}
          busy={busy}
          isSaved={isSaved}
          problem={problem}
          onChange={(place) => {
            setNow({ ...now, place })
            setIsSaved(false)
            if (problem && !problem.conflict) setProblem(null)
          }}
          onSave={() => void save()}
          onReload={() => {
            setProblem(null)
            setRound((n) => n + 1)
          }}
        />
      )}
      <ModelsHere />
    </SettingsCard>
  )
}
