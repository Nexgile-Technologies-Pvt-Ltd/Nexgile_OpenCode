/**
 * Writes notes about one agent or about many at once (BLD-3): a value for a note that every agent has, or a note of this agent alone. All of them are
 * written or none. When somebody else was faster nothing is written: the dialog says who, and a second press is about what is there now.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import { registryKeyOf, STUDIO_VALUES_LIMITS as V, type StudioAgentRef, type StudioNoteValue, type StudioValueChange } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../../format'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { codeOf, detailString, reasonOf } from '../../../shell/errors'
import type { StudioClient } from '../../home-store'
import { useOnce } from '../../once'
import { FIELD, LABEL, useStep } from '../../release/parts'
import { isGroup, isText, isTyped, useUnsentForm } from '../../unsent'
import { Refused, useOrgPeople } from './dialogs'
import { draftOf, EMPTY_DRAFT, NoteField, valuesIn, type NoteDef, type NoteDraft } from './NoteFields'
import { problemWords, valueWords } from './note-words'
import { conflictOf } from './registry-words'

/** One agent with what stands in each of the notes now. */
export interface NoteTarget {
  of: StudioAgentRef
  name: string
  /** By the `note` of its `NoteDef`: the value and its number. Left out: nothing was ever noted there. */
  now: Readonly<Record<string, { value: Parameters<typeof draftOf>[0]; revision: number } | undefined>>
}

export interface ValueDialogProps {
  client: StudioClient
  orgId: string
  title: string
  targets: readonly NoteTarget[]
  /** The notes that are written here. Empty: a new one of these agents alone, whose name the person gives. */
  defs?: readonly NoteDef[]
  /** The person chooses one of these first, or a new note of these agents alone. */
  offers?: readonly NoteDef[]
  /** Names that agents of the organisation have already. */
  names?: readonly string[]
  /** Of several notes, those that stay empty are left as they are: whoever fills in what is missing need not do it all at once. */
  mayStayEmpty?: boolean
  onChanged(): void
  onDone(changed: number): void
  onClose(): void
}

const whereOf = (of: StudioAgentRef, note: string): string => `${JSON.stringify(of)} ${registryKeyOf(note)}`
/** So many agents stand in a sentence, and so many values below it. */
const [NAMED, SHOWN] = [3, 5]
/** No field and no note can have this name: it has a colon. */
const NEW = ':new'
const PROBLEMS: ReadonlySet<string> = new Set(['no_number', 'no_day', 'no_choice', 'one_choice', 'no_member'])
/** A note of one agent alone is always a text. */
const OWN: Pick<NoteDef, 'kind' | 'choices' | 'several' | 'isRequired'> = { kind: 'text', choices: [], several: false, isRequired: false }
const idsOf = ({ values, person }: NoteDraft): string => JSON.stringify([values, person?.userId])
/** What all of them have, or nothing when they differ. */
const inCommon = (targets: readonly NoteTarget[], note: string): NoteDraft => {
  const drafts = targets.map(({ now }) => draftOf(now[note]?.value ?? null))
  return drafts.length > 0 && drafts.every((draft) => idsOf(draft) === idsOf(drafts[0]!)) ? drafts[0]! : EMPTY_DRAFT
}

interface ValueForm {
  which: string | null
  /** Of a new note. */
  name: string
  drafts: Readonly<Record<string, NoteDraft>>
}
const isDraft = (kept: unknown): kept is NoteDraft => isGroup(kept) && Array.isArray(kept.values) && kept.values.every(isText) && (kept.person === null || (isTyped(kept.person) && 'userId' in kept.person && 'displayName' in kept.person && 'email' in kept.person))
const isValueForm = (kept: unknown): kept is ValueForm => isGroup(kept) && (kept.which === null || isText(kept.which)) && isText(kept.name) && isGroup(kept.drafts) && Object.values(kept.drafts).every(isDraft)

export function ValueDialog({ client, orgId, title, targets: newest, defs: given = [], offers, names = [], mayStayEmpty = false, onChanged, onDone, onClose }: ValueDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  // The page reads its agents again by itself, and `there` below holds what somebody else wrote, once the person was told
  const [targets] = useState(newest)
  const { form: { which, name, drafts }, change: keep, forget } = useUnsentForm<ValueForm>(
    `registry-value.${orgId}`, JSON.stringify([targets.map(({ of, now }) => [of, ...(offers ?? given).map(({ note }) => now[note]?.revision ?? 0)]), offers !== undefined, mayStayEmpty]),
    { which: offers && offers.length > 0 ? null : NEW, name: '', drafts: {} }, isValueForm,
  )
  const defs = offers ? offers.filter(({ note }) => note === which) : given
  const isNew = defs.length === 0
  const isAsked = offers !== undefined && which === null
  const shown: readonly NoteDef[] = isNew ? [{ ...OWN, note: name.trim(), name: t('studio.registry.value.value') }] : defs
  const [wrong, setWrong] = useState<{ of: 'which' | 'name' | number; words: string } | null>(null)
  const people = useOrgPeople(client, orgId, shown.some(({ kind }) => kind === 'person'))
  /** What the service said stands at the refused ones, by agent and note. The next press is about that, also before the page has read it again. */
  const [there, setThere] = useState<Readonly<Record<string, { agent: string; revision: number; value?: StudioNoteValue | null; kind: NoteDef['kind']; isNews: boolean }>>>({})
  const once = useOnce()
  const { busy, error, run } = useStep(undefined)
  const keyOf = (def: NoteDef): string => (isNew ? '' : def.note)
  const draftNow = (def: NoteDef): NoteDraft => drafts[keyOf(def)] ?? (isNew ? EMPTY_DRAFT : inCommon(targets, def.note))
  const change = (def: NoteDef, draft: NoteDraft) => {
    setWrong(null)
    keep({ drafts: { ...drafts, [keyOf(def)]: draft } })
  }

  const close = () => {
    forget()
    onClose()
  }

  const wrongHere = (): NonNullable<typeof wrong> | null => {
    if (isAsked) return { of: 'which', words: t('studio.registry.value.chooseNote') }
    if (isNew) {
      const typed = name.trim()
      if (typed === '') return { of: 'name', words: t('studio.registry.value.nameMissing') }
      if (typed.includes(':')) return { of: 'name', words: t('studio.registry.value.colon') }
      const taken = targets.flatMap(({ now }) => Object.entries(now)).find(([known, there]) => there?.value && registryKeyOf(known) === registryKeyOf(typed))
      if (taken) return { of: 'name', words: t('studio.registry.value.nameThere', { name: written(taken[0]) }) }
    }
    const values = shown.map((def) => valuesIn(def, draftNow(def)))
    const long = shown.findIndex(({ kind }, nth) => kind === 'text' && [...(values[nth]![0] ?? '')].length > V.text)
    if (long >= 0) return { of: long, words: t('studio.registry.value.long', { max: formatNumber(V.text) }) }
    if ((isNew || mayStayEmpty) && values.every((one) => one.length === 0)) return { of: 0, words: t('studio.registry.value.missing') }
    return null
  }

  const send = () => {
    const first = wrongHere()
    setWrong(first)
    if (first) return
    const sent = shown.flatMap((def, nth) => {
      const values = valuesIn(def, draftNow(def))
      return mayStayEmpty && values.length === 0 ? [] : [{ def, nth, values }]
    })
    const changes: StudioValueChange[] = targets.flatMap(({ of, now }) => sent.map(({ def, values }) => ({ of, note: def.note, values, revision: Math.max(now[def.note]?.revision ?? 0, there[whereOf(of, def.note)]?.revision ?? 0) })))
    void run('value', async ({ isThere }) => {
      try {
        const body = { changes }
        const { changed } = await once(body, (idempotencyKey) => client.call('studio.registry.setValues', { params: { orgId }, body }, { idempotencyKey }))
        forget()
        onDone(changed)
      } catch (caught) {
        const reason = reasonOf(caught)
        const nth = /^changes\.(\d+)\.values$/.exec(detailString(caught, 'field') ?? '')
        if (codeOf(caught) === 'validation_failed' && reason && PROBLEMS.has(reason) && nth) {
          setWrong({ of: sent[Number(nth[1]) % sent.length]?.nth ?? 0, words: problemWords(t, reason as 'no_day') })
          return
        }
        const conflict = conflictOf(caught)
        if (conflict?.reason === 'changed') {
          if (isThere()) setThere(Object.fromEntries((conflict.notes ?? []).flatMap(({ nth: at, revision, value }) => {
            const [change, target, one] = [changes[at], targets[Math.floor(at / sent.length)], sent[at % sent.length]]
            return change && target && one ? [[whereOf(change.of, change.note), { agent: target.name, revision, value, kind: one.def.kind, isNews: target.now[change.note] !== undefined }]] : []
          })))
          onChanged()
        }
        throw caught
      }
      onChanged()
      if (isThere()) onClose()
    })
  }
  const refused = Object.values(there)
  const isRefused = refused.length > 0 && conflictOf(error)?.reason === 'changed'
  // Somebody writes a note of these agents alone, and one of them has it already: nobody was faster, the list only did not show it
  const wasThere = isRefused && refused.every(({ isNews }) => !isNews)
  const about = targets.length === 1 ? t('studio.registry.note.aboutOne', { agent: targets[0]!.name }) : t('studio.registry.note.about', { count: targets.length, number: formatNumber(targets.length) })
  const canTakeAway = !isNew && !mayStayEmpty && targets.some(({ now }) => defs.some(({ note }) => now[note]?.value))
  return (
    <SettingsDialog
      name="registry-value" title={title} busy={busy !== null} onClose={close} onSubmit={send} wide
      actions={<><SecondaryButton onClick={close} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy !== null}>{t(busy ? 'studio.registry.note.busy' : 'studio.registry.note.save')}</PrimaryButton></>}
    >
      <p dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-value-about={targets.length}>{about}</p>
      {wasThere ? <Notice><p data-registry-refused="">{t('studio.registry.refused.there', { count: refused.length, number: formatNumber(refused.length), agents: formatList(refused.slice(0, NAMED).map(({ agent }) => written(agent))) })}</p></Notice>
        : <Refused error={error} names={new Map(targets.flatMap(({ of, name: known }) => ('agent' in of ? [[of.agent, known] as const] : [])))} />}
      {isRefused && (
        <ul role="list" className="flex min-w-0 flex-col gap-1 text-label-sm" data-value-there={refused.length}>
          {refused.flatMap(({ agent, value, kind }) => (value === undefined ? [] : [{ agent, words: value ? valueWords(t, value, kind) : t('studio.registry.value.nothing') }])).slice(0, SHOWN)
            .map(({ agent, words }, nth) => <li key={nth} dir="auto" className="wrap-anywhere">{targets.length === 1 ? t('studio.registry.value.thereNow', { value: words }) : t('studio.registry.value.thereAt', { agent: written(agent), value: words })}</li>)}
        </ul>
      )}
      <div className="flex min-w-0 flex-col gap-4">
        {offers && offers.length > 0 && (
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-which`} className={LABEL}>{t('studio.registry.value.which')}</label>
            <select id={`${id}-which`} autoFocus value={which ?? ''} disabled={busy !== null} aria-invalid={wrong?.of === 'which' || undefined} aria-describedby={wrong?.of === 'which' ? `${id}-which-wrong` : undefined} onChange={({ target }) => { setWrong(null); keep({ which: target.value }) }} className={`${FIELD} h-9 w-full text-label-sm max-sm:h-11`} data-value-which="">
              <option value="" disabled>{t('studio.registry.value.chooseNote')}</option>
              {offers.map(({ note, name: known }) => <option key={note} value={note}>{known}</option>)}
              <option value={NEW}>{t('studio.registry.value.newNote')}</option>
            </select>
            {wrong?.of === 'which' && <p id={`${id}-which-wrong`} role="alert" className="text-label-sm text-destructive">{wrong.words}</p>}
          </div>
        )}
        {isNew && !isAsked && (
          <>
            <TextField id={`${id}-name`} label={t('studio.registry.value.name')} hint={t('studio.registry.value.nameHint')} list={`${id}-names`} value={name} maxLength={V.name} dir="auto" autoFocus={!offers} autoComplete="off" disabled={busy !== null} error={wrong?.of === 'name' ? wrong.words : null} onChange={({ target }) => { setWrong(null); keep({ name: target.value }) }} data-value-name="" />
            <datalist id={`${id}-names`}>{names.map((known) => <option key={known} value={known} />)}</datalist>
          </>
        )}
        {!isAsked && shown.map((def, nth) => <NoteField key={isNew ? 'new' : def.note} def={def} draft={draftNow(def)} onChange={(draft) => change(def, draft)} people={people} disabled={busy !== null} wrong={wrong?.of === nth ? wrong.words : null} autoFocus={!isNew && !offers && nth === 0} />)}
      </div>
      {canTakeAway && <p className="text-label-sm text-secondary">{t('studio.registry.value.emptyTakes')}</p>}
    </SettingsDialog>
  )
}
