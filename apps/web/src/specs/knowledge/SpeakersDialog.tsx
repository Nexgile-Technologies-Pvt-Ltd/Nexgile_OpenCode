/**
 * DRD-14: **Name the speakers** of a meeting that was written down. A recording says only that several people speak; whoever
 * was there knows who they are, by something each of them said. The names make a new version of the text, which search and
 * the agent read from then on. Two speakers with one name become one.
 */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { KNOWLEDGE_SPEAKER_NAME_MAX_CHARS, type KnowledgeFile, type KnowledgeSpeakers, type PlatformClient } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { SpecsProblem } from '../specs-errors'
import { KNOWLEDGE_POLL_MS } from './model'
import { changedNames, speakersOnceRead, speakersProblem, unusableNames } from './recordings-model'

export interface SpeakersDialogProps {
  orgId: string
  file: Pick<KnowledgeFile, 'id' | 'name'>
  client: Pick<PlatformClient, 'call'>
  /** Names of people here, offered while typing. */
  people: readonly string[]
  onNamed(file: KnowledgeFile): void
  onClose(): void
}

export function SpeakersDialog({ orgId, file, client, people, onNamed, onClose }: SpeakersDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const [found, setFound] = useState<KnowledgeSpeakers | null>(null)
  const [typed, setTyped] = useState<ReadonlyMap<string, string>>(new Map())
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [busy, setBusy] = useState(false)
  /** Asked for again: `because` is what the person is told once the speakers are there. */
  const [round, setRound] = useState<{ because: SpecsProblem | null }>({ because: null })
  const [unusable, setUnusable] = useState<ReadonlySet<string>>(new Set())

  useEffect(() => {
    let current = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const wait = () => new Promise<void>((resolve) => (timer = setTimeout(resolve, KNOWLEDGE_POLL_MS)))
    speakersOnceRead(() => client.call('specs.knowledge.speakers.list', { params: { orgId, fileId: file.id } }), wait).then(
      (answer) => {
        if (!current) return
        setFound(answer)
        setProblem(round.because)
      },
      (error: unknown) => current && setProblem(speakersProblem(error)),
    )
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [client, orgId, file.id, round])

  const again = (because: SpecsProblem | null) => {
    setFound(null)
    setProblem(null)
    setRound({ because })
  }

  async function save() {
    if (busy || !found) return
    const names = changedNames(found.speakers, typed)
    if (names.length === 0) return onClose()
    const wrong = unusableNames(names)
    setUnusable(wrong)
    if (wrong.size > 0) {
      setProblem(null)
      return document.getElementById(`${id}-${found.speakers.findIndex((s) => wrong.has(s.label))}`)?.focus()
    }
    setBusy(true)
    setProblem(null)
    try {
      onNamed((await client.call('specs.knowledge.speakers.name', { params: { orgId, fileId: file.id }, body: { version: found.version, names } })).file)
    } catch (error) {
      const why = speakersProblem(error)
      setBusy(false)
      // somebody else named them meanwhile: the fields keep what was typed, for the speakers that are still called so
      if (why.key === 'specs.knowledge.recordings.speakers.changed') again(why)
      else setProblem(why)
    }
  }

  return (
    <SettingsDialog
      name="speakers"
      wide="lg"
      scrollBody
      title={t('specs.knowledge.recordings.speakers.title')}
      description={<p className="break-words">{t('specs.knowledge.recordings.speakers.help', { name: file.name })}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void save()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>
            {t('specs.knowledge.cancel')}
          </SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !found || found.speakers.length === 0} data-speakers-save="">
            {t(busy ? 'specs.knowledge.recordings.speakers.saving' : 'specs.knowledge.recordings.speakers.save')}
          </PrimaryButton>
        </>
      }
    >
      {!found && !problem && <SkeletonRows rows={3} label={t('specs.knowledge.recordings.speakers.loading')} />}
      {found && found.speakers.length === 0 && <p className="text-label-sm">{t('specs.knowledge.recordings.speakers.none')}</p>}
      {found && found.speakers.length > 0 && (
        <ul className="flex min-w-0 flex-col gap-4" data-speakers={found.version}>
          {found.speakers.map((s, i) => (
            <li key={s.label} className="flex min-w-0 flex-col gap-1.5" data-speaker={s.label}>
              <TextField
                id={`${id}-${i}`}
                label={t('specs.knowledge.recordings.speakers.field', { speaker: s.label })}
                value={typed.get(s.label) ?? ''}
                placeholder={s.label}
                maxLength={KNOWLEDGE_SPEAKER_NAME_MAX_CHARS}
                autoComplete="off"
                {...(people.length > 0 ? { list: `${id}-people` } : {})}
                error={unusable.has(s.label) ? t('specs.knowledge.recordings.speakers.invalid') : undefined}
                aria-describedby={`${unusable.has(s.label) ? `${id}-${i}-error ` : ''}${id}-${i}-says`}
                disabled={busy}
                onChange={(e) => {
                  setTyped((now) => new Map(now).set(s.label, e.target.value))
                  if (unusable.has(s.label)) setUnusable(new Set([...unusable].filter((label) => label !== s.label)))
                }}
                data-speaker-name=""
              />
              <p id={`${id}-${i}-says`} className="break-words text-label-sm text-foreground/70">
                {t('specs.knowledge.recordings.speakers.turns', { count: s.turns, at: s.at })}
                {s.example && <> {t('specs.knowledge.recordings.speakers.example', { text: s.example })}</>}
              </p>
            </li>
          ))}
        </ul>
      )}
      {people.length > 0 && (
        <datalist id={`${id}-people`}>
          {people.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
      )}
      <SpecsProblemNotice problem={problem} {...(found ? {} : { onRetry: () => again(null) })} />
    </SettingsDialog>
  )
}
