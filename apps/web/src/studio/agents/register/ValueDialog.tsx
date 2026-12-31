/**
 * Writes notes about one agent or about many at once (BLD-3): a value for a note that every agent has, or a note of this agent alone. All of them are
 * written or none. When somebody else was faster nothing is written: the dialog says who, and a second press is about what is there now.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { registryKeyOf, STUDIO_VALUES_LIMITS as V, type StudioAgentRef, type StudioValueChange } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { PrimaryButton, SecondaryButton, TextField } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { codeOf, detailString, reasonOf } from '../../../shell/errors'
import type { StudioClient } from '../../home-store'
import { useOnce } from '../../once'
import { FIELD, LABEL, useStep } from '../../release/parts'
import { Refused, useOrgPeople } from './dialogs'
import { draftOf, EMPTY_DRAFT, NoteField, valuesIn, type NoteDef, type NoteDraft } from './NoteFields'
import { problemWords } from './note-words'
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

export function ValueDialog({ client, orgId, title, targets, defs: given = [], offers, names = [], mayStayEmpty = false, onChanged, onDone, onClose }: ValueDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const [which, setWhich] = useState<string | null>(offers && offers.length > 0 ? null : NEW)
  const defs = offers ? offers.filter(({ note }) => note === which) : given
  const isNew = defs.length === 0
  const isAsked = offers !== undefined && which === null
  const [name, setName] = useState('')
  const shown: readonly NoteDef[] = isNew ? [{ ...OWN, note: name.trim(), name: t('studio.registry.value.value') }] : defs
  const [drafts, setDrafts] = useState<Readonly<Record<string, NoteDraft>>>({})
  const [wrong, setWrong] = useState<{ of: 'which' | 'name' | number; words: string } | null>(null)
  const people = useOrgPeople(client, orgId, shown.some(({ kind }) => kind === 'person'))
  const once = useOnce()
  const { busy, error, run } = useStep(undefined)
  const keyOf = (def: NoteDef): string => (isNew ? '' : def.note)
  const draftNow = (def: NoteDef): NoteDraft => drafts[keyOf(def)] ?? (isNew ? EMPTY_DRAFT : inCommon(targets, def.note))
  const change = (def: NoteDef, draft: NoteDraft) => {
    setWrong(null)
    setDrafts((before) => ({ ...before, [keyOf(def)]: draft }))
  }

  const wrongHere = (): NonNullable<typeof wrong> | null => {
    if (isAsked) return { of: 'which', words: t('studio.registry.value.chooseNote') }
    if (isNew) {
      const typed = name.trim()
      if (typed === '') return { of: 'name', words: t('studio.registry.value.nameMissing') }
      if (typed.includes(':')) return { of: 'name', words: t('studio.registry.value.colon') }
      if (targets.some(({ now }) => Object.entries(now).some(([known, there]) => there?.value && registryKeyOf(known) === registryKeyOf(typed)))) return { of: 'name', words: t('studio.registry.value.nameThere', { name: typed }) }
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
    const changes: StudioValueChange[] = targets.flatMap(({ of, now }) => sent.map(({ def, values }) => ({ of, note: def.note, values, revision: now[def.note]?.revision ?? 0 })))
    void run('value', async ({ isThere }) => {
      try {
        const body = { changes }
        const { changed } = await once(body, (idempotencyKey) => client.call('studio.registry.setValues', { params: { orgId }, body }, { idempotencyKey }))
        onDone(changed)
      } catch (caught) {
        const reason = reasonOf(caught)
        const nth = /^changes\.(\d+)\.values$/.exec(detailString(caught, 'field') ?? '')
        if (codeOf(caught) === 'validation_failed' && reason && PROBLEMS.has(reason) && nth) {
          setWrong({ of: sent[Number(nth[1]) % sent.length]?.nth ?? 0, words: problemWords(t, reason as 'no_day') })
          return
        }
        if (conflictOf(caught)?.reason === 'changed') onChanged()
        throw caught
      }
      onChanged()
      if (isThere()) onClose()
    })
  }
  const about = targets.length === 1 ? t('studio.registry.note.aboutOne', { agent: targets[0]!.name }) : t('studio.registry.note.about', { count: targets.length, number: formatNumber(targets.length) })
  const canTakeAway = !isNew && !mayStayEmpty && targets.some(({ now }) => defs.some(({ note }) => now[note]?.value))
  return (
    <SettingsDialog
      name="registry-value" title={title} busy={busy !== null} onClose={onClose} onSubmit={send} wide
      actions={<><SecondaryButton onClick={onClose} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy !== null}>{t(busy ? 'studio.registry.note.busy' : 'studio.registry.note.save')}</PrimaryButton></>}
    >
      <p dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-value-about={targets.length}>{about}</p>
      <Refused error={error} names={new Map(targets.flatMap(({ of, name: known }) => ('agent' in of ? [[of.agent, known] as const] : [])))} />
      <div className="flex min-w-0 flex-col gap-4">
        {offers && offers.length > 0 && (
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-which`} className={LABEL}>{t('studio.registry.value.which')}</label>
            <select id={`${id}-which`} autoFocus value={which ?? ''} disabled={busy !== null} aria-invalid={wrong?.of === 'which' || undefined} aria-describedby={wrong?.of === 'which' ? `${id}-which-wrong` : undefined} onChange={({ target }) => { setWrong(null); setWhich(target.value) }} className={`${FIELD} h-9 w-full text-label-sm max-sm:h-11`} data-value-which="">
              <option value="" disabled>{t('studio.registry.value.chooseNote')}</option>
              {offers.map(({ note, name: known }) => <option key={note} value={note}>{known}</option>)}
              <option value={NEW}>{t('studio.registry.value.newNote')}</option>
            </select>
            {wrong?.of === 'which' && <p id={`${id}-which-wrong`} role="alert" className="text-label-sm text-destructive">{wrong.words}</p>}
          </div>
        )}
        {isNew && !isAsked && (
          <>
            <TextField id={`${id}-name`} label={t('studio.registry.value.name')} hint={t('studio.registry.value.nameHint')} list={`${id}-names`} value={name} maxLength={V.name} dir="auto" autoFocus={!offers} autoComplete="off" disabled={busy !== null} error={wrong?.of === 'name' ? wrong.words : null} onChange={({ target }) => { setWrong(null); setName(target.value) }} data-value-name="" />
            <datalist id={`${id}-names`}>{names.map((known) => <option key={known} value={known} />)}</datalist>
          </>
        )}
        {!isAsked && shown.map((def, nth) => <NoteField key={isNew ? 'new' : def.note} def={def} draft={draftNow(def)} onChange={(draft) => change(def, draft)} people={people} disabled={busy !== null} wrong={wrong?.of === nth ? wrong.words : null} autoFocus={!isNew && !offers && nth === 0} />)}
      </div>
      {canTakeAway && <p className="text-label-sm text-secondary">{t('studio.registry.value.emptyTakes')}</p>}
    </SettingsDialog>
  )
}
