/** A new simulated user or a new wish (QUA-4): a file in `personas/` or `wishes/`, which becomes a version of the project. */
import { startOf } from '@nexgile/agent-spec/cut'
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Sparkles } from 'lucide-react'
import type { PackageModel } from '@nexgile/agent-spec/files'
import { PACKAGE_LIMITS as L } from '@nexgile/agent-spec/schema'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_PROJECT_LIMITS } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { navigateShell } from '../../shell/router'
import { keepUnsentText, unsentText } from '../assistant/unsent'
import type { StudioClient } from '../home-store'
import { FIELD, Labelled, saidOf, Segments } from '../judges/parts'
import { useOnce } from '../once'
import { studioProjectPath } from '../paths'
import { useStep } from '../release/parts'
import { isGroup, isText, keepUnsent, unsentOf } from '../unsent'
import { fileOf, NO_USER, NO_WISH, type NewUser, type NewWish, partnersOf, problemsOf, type Thing } from './new-thing'
import { Refused } from './parts'
import { roundProblem } from './words'

interface NewThingProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  orgSlug: string
  model: PackageModel
  /** The newest version: the file becomes a new one after it. */
  version: number
  onClose(): void
  onMade(made: { kind: Thing['kind']; id: string; title: string }): Promise<void>
}

interface Written { kind: Thing['kind']; user: NewUser; wish: NewWish }
const sameKind = <T extends object>(one: unknown, first: T): one is T => isGroup(one) && Object.entries(first).every(([name, value]) => typeof one[name] === typeof value)
const isWritten = (kept: unknown): kept is Written => isGroup(kept) && isText(kept.kind) && ['personas', 'wishes'].includes(kept.kind) && sameKind(kept.user, NO_USER) && sameKind(kept.wish, NO_WISH)

export function NewThing({ client, params, orgSlug, model, version, onClose, onMade }: NewThingProps) {
  const { t } = useTranslation()
  const id = useId()
  const { projectId } = params
  const partners = useMemo(() => partnersOf(model), [model])
  const place = `rounds.new.${projectId}`
  const [{ kind, user, wish }, setWritten] = useState<Written>(() => {
    const kept = unsentOf(place, isWritten)
    // whoever has no wish yet needs one first: without it nobody can talk
    if (!kept) return { kind: Object.keys(model.wishes).length === 0 ? 'wishes' : 'personas', user: NO_USER, wish: { ...NO_WISH, with: partners.length === 1 ? partners[0]!.name : '', letter: partners.length === 1 ? (partners[0]!.letters[0] ?? '') : '' } }
    return partners.some(({ name }) => name === kept.wish.with) ? kept : { ...kept, wish: { ...kept.wish, with: '', letter: '' } }
  })
  const write = (next: Partial<Written>) => {
    const all = { kind, user, wish, ...next }
    setWritten(all)
    keepUnsent(place, all)
  }
  const [isTouched, setTouched] = useState(false)
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, roundProblem)
  const thing: Thing = kind === 'personas' ? { kind, value: user } : { kind, value: wish }
  const problems = problemsOf(thing)
  const [impossible, setImpossible] = useState<string | null>(null)
  const partner = partners.find(({ name }) => name === wish.with)
  const needs = partner?.needs.filter((name) => name !== wish.letter) ?? []
  const wrong = (name: string): string | undefined => {
    const problem = problems[name]
    if (!problem || (problem === 'missing' && !isTouched)) return undefined
    return t({ missing: 'studio.rounds.new.missing', tooLong: 'studio.rounds.new.tooLong', tooManyLines: 'studio.rounds.new.tooManyLines' }[problem], { most: formatNumber(L.personaLines), characters: formatNumber(['knows', 'neverSays'].includes(name) ? L.personaLine : L.personaText) })
  }
  const save = () => {
    setTouched(true)
    setImpossible(null)
    if (Object.keys(problems).length > 0) return
    const made = fileOf(thing, model)
    if (!made.ok) return setImpossible(made.why)
    const title = thing.value.title.trim()
    void run('save', async () => {
      const body = { base: version, message: startOf(t(kind === 'personas' ? 'studio.rounds.new.messageUser' : 'studio.rounds.new.messageWish', { title }), STUDIO_PROJECT_LIMITS.message), files: [{ path: made.path, content: made.text }], deleted: [] }
      await once(body, (idempotencyKey) => client.call('studio.versions.save', { params, body }, { idempotencyKey }))
      keepUnsent(place, null)
      await onMade({ kind, id: made.id, title })
    })
  }
  const askAssistant = () => {
    const words = t('studio.rounds.new.ask')
    // what the person has begun to write there stays
    const begun = unsentText(projectId, null).trimEnd()
    if (!begun.includes(words)) keepUnsentText(projectId, null, begun === '' ? words : `${begun}\n${words}`)
    navigateShell(studioProjectPath(orgSlug, projectId, 'assistant'))
  }
  const field = (name: string, label: string, hint: string | undefined, value: string, change: (value: string) => void, rows: number) => {
    const problem = wrong(name)
    const own = { ...saidOf(`${id}-${name}`, hint, problem), dir: 'auto' as const, value, disabled: busy !== null, 'data-new-field': name }
    return (
      <Labelled key={name} id={`${id}-${name}`} label={label} hint={hint} problem={problem}>
        {rows === 1 ? <input {...own} type="text" autoComplete="off" maxLength={L.title} onChange={(event) => change(event.target.value)} className={`${FIELD} h-9 w-full`} />
        : <textarea {...own} rows={rows} onChange={(event) => change(event.target.value)} className={`${FIELD} w-full py-1.5`} />}
      </Labelled>
    )
  }
  const setUser = (next: Partial<NewUser>) => write({ user: { ...user, ...next } })
  const setWish = (next: Partial<NewWish>) => write({ wish: { ...wish, ...next } })
  return (
    <SettingsDialog
      name="new-simulated" wide="lg" scrollBody busy={busy !== null} title={t('studio.rounds.new.title')} onClose={onClose} onSubmit={save}
      description={<p>{t(kind === 'personas' ? 'studio.rounds.new.aboutUser' : 'studio.rounds.new.aboutWish')}</p>}
      actions={
        <>
          <SecondaryButton onClick={askAssistant} disabled={busy !== null} className="me-auto gap-1.5" data-ask-assistant=""><Sparkles aria-hidden="true" className="size-4" />{t('studio.rounds.new.assistant')}</SecondaryButton>
          <SecondaryButton onClick={onClose} disabled={busy !== null}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy !== null || (kind === 'wishes' && partners.length === 0)} data-save-new="">{t(busy ? 'studio.rounds.new.saving' : 'studio.rounds.new.save')}</PrimaryButton>
        </>
      }
    >
      <Segments
        label={t('studio.rounds.new.kind')} name="kind" value={kind} disabled={busy !== null} onChange={(next) => { setTouched(false); setImpossible(null); write({ kind: next }) }}
        options={[['personas', t('studio.rounds.new.user')], ['wishes', t('studio.rounds.new.wish')]]}
      />
      {kind === 'personas' ? (
        <div key="user" className="flex min-w-0 flex-col gap-3">
          {field('title', t('studio.rounds.new.userTitle'), t('studio.rounds.new.userTitleHint'), user.title, (title) => setUser({ title }), 1)}
          {field('who', t('studio.rounds.new.who'), t('studio.rounds.new.whoHint'), user.who, (who) => setUser({ who }), 3)}
          {field('writes', t('studio.rounds.new.writes'), t('studio.rounds.new.writesHint'), user.writes, (writes) => setUser({ writes }), 2)}
          {field('knows', t('studio.rounds.new.userKnows'), t('studio.rounds.new.linesHint'), user.knows, (knows) => setUser({ knows }), 2)}
          {field('neverSays', t('studio.rounds.new.neverSays'), t('studio.rounds.new.neverSaysHint'), user.neverSays, (neverSays) => setUser({ neverSays }), 2)}
          <Tick isOn={user.attacks} disabled={busy !== null} onChange={(attacks) => setUser({ attacks })} name="attacks" label={t('studio.rounds.new.attacks')} hint={t('studio.rounds.new.attacksHint')} />
        </div>
      ) : (
        <div key="wish" className="flex min-w-0 flex-col gap-3">
          {partners.length === 0 && <Notice tone="info"><p data-nobody-to-talk="">{t('studio.rounds.new.nobody')}</p></Notice>}
          {field('title', t('studio.rounds.new.wishTitle'), t('studio.rounds.new.wishTitleHint'), wish.title, (title) => setWish({ title }), 1)}
          <Labelled id={`${id}-with`} label={t('studio.rounds.new.with')} hint={t('studio.rounds.new.withHint')} problem={wrong('with')}>
            <select {...saidOf(`${id}-with`, 'x', wrong('with'))} value={wish.with} disabled={busy !== null || partners.length === 0} onChange={(event) => setWish({ with: event.target.value, letter: partners.find(({ name }) => name === event.target.value)?.letters[0] ?? '' })} className={`${FIELD} select-long-label h-9 w-full truncate`} data-new-field="with">
              <option value="">{t('studio.tests.value.choose')}</option>
              {(['agents', 'workflows'] as const).map((part) => {
                const some = partners.filter(({ name }) => name.startsWith(`${part}/`))
                return some.length > 0 && <optgroup key={part} label={t(part === 'agents' ? 'studio.rounds.new.agents' : 'studio.rounds.new.workflows')}>{some.map(({ name, title }) => <option key={name} value={name}>{written(title)}</option>)}</optgroup>
              })}
            </select>
          </Labelled>
          {partner && partner.letters.length > 1 && (
            <Labelled id={`${id}-letter`} label={t('studio.rounds.new.letter')} hint={t('studio.rounds.new.letterHint')} problem={wrong('letter')}>
              <select {...saidOf(`${id}-letter`, 'x', wrong('letter'))} value={wish.letter} disabled={busy !== null} onChange={(event) => setWish({ letter: event.target.value })} className={`${FIELD} h-9 w-full`} data-new-field="letter">
                {partner.letters.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            </Labelled>
          )}
          {needs.length > 0 && <p className="text-label-sm text-secondary" data-needs={needs.length}>{t('studio.rounds.new.needs', { fields: formatList(needs) })}</p>}
          {field('wants', t('studio.rounds.new.wants'), t('studio.rounds.new.wantsHint'), wish.wants, (wants) => setWish({ wants }), 3)}
          {field('knows', t('studio.rounds.new.wishKnows'), t('studio.rounds.new.linesHint'), wish.knows, (knows) => setWish({ knows }), 2)}
          <Tick isOn={wish.refused} disabled={busy !== null} onChange={(refused) => setWish({ refused })} name="refused" label={t('studio.rounds.new.refused')} hint={t('studio.rounds.new.refusedHint')} />
        </div>
      )}
      {impossible && <Notice><p dir="auto" className="wrap-anywhere" data-impossible="">{impossible}</p></Notice>}
      <Refused error={error} />
    </SettingsDialog>
  )
}

function Tick({ isOn, onChange, label, hint, name, disabled }: { isOn: boolean; onChange(isOn: boolean): void; label: string; hint: string; name: string; disabled: boolean }) {
  const id = useId()
  return (
    <div className="flex min-w-0 items-start gap-2">
      <input id={id} type="checkbox" className="mt-0.5 size-4 shrink-0" checked={isOn} disabled={disabled} aria-describedby={`${id}-hint`} onChange={(event) => onChange(event.target.checked)} data-new-field={name} />
      <div className="flex min-w-0 flex-col">
        <label htmlFor={id} className="font-medium pointer-coarse:pb-1 wrap-anywhere">{label}</label>
        <p id={`${id}-hint`} className="text-label-sm text-secondary">{hint}</p>
      </div>
    </div>
  )
}
