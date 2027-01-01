/** "Which one is right?" (CMP-6): what the company map says, what the note or the term says, and what each answer does. */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { COMPANY_NOTE_CHOICES, createIdempotencyKey, type CompanyNote, type CompanyNoteChoice } from '@nexgile/platform-client'
import { Refused } from '../../cloud/data/parts'
import { useStep } from '../../cloud/use-step'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { apart } from '../../shell/display'
import { aboutWords, choiceWords, noteProblem, whereWords, type NotesClient } from './words'

const TEXT = 'min-w-0 rounded-md border border-border bg-sunken px-3 py-2.5 text-label whitespace-pre-line wrap-anywhere'

export interface DecideDialogProps {
  /** With its entry, and with the right to decide. */
  note: CompanyNote & { id: string; version: number; entry: NonNullable<CompanyNote['entry']> }
  client: NotesClient
  orgId: string
  onClose(): void
  /** Somebody else was faster, or it is gone: what is shown is old. */
  onOld(): void
  onDecided(note: CompanyNote, right: CompanyNoteChoice): void
}

export function DecideDialog({ note, client, orgId, onClose, onOld, onDecided }: DecideDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const [right, setRight] = useState<CompanyNoteChoice | null>(null)
  // what the person compares stays as it was when they opened it: a newer version is another question
  const [seen] = useState(note)
  const { busy, error, run, clear } = useStep()
  // the same answer once more, after one that got lost, is the same press
  const keys = useRef(new Map<CompanyNoteChoice, string>())
  const isOld = error !== null && noteProblem(error).isOld === true
  const save = () => {
    if (right === null || isOld) return
    const key = keys.current.get(right) ?? createIdempotencyKey()
    keys.current.set(right, key)
    run(async () => {
      try {
        const { note: next } = await client.call('companyMapNotes.decide', { params: { orgId, noteId: seen.id }, body: { right, expectedVersion: seen.version } }, { idempotencyKey: key })
        onDecided(next, right)
      } catch (refused) {
        if (noteProblem(refused).isOld) onOld()
        throw refused
      }
    })
  }
  const word = aboutWords(seen)
  return (
    <SettingsDialog
      name="decide-note" wide="lg" scrollBody busy={busy} title={t('companyMap.notes.decide.title', { name: apart(word) })} description={<p>{t('companyMap.notes.decide.about')}</p>} onClose={onClose} onSubmit={save}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy || right === null || isOld} data-decide-note-now="">{t(busy ? 'companyMap.notes.decide.busy' : 'companyMap.notes.decide.do')}</PrimaryButton></>}
    >
      <div className="grid min-w-0 gap-3 @container sm:grid-cols-2">
        <section aria-labelledby={`${id}-map`} className="flex min-w-0 flex-col gap-1.5">
          <h3 id={`${id}-map`} className="text-label-sm font-medium text-secondary wrap-anywhere">{t('companyMap.notes.decide.map', { name: apart(seen.entry.title) })}</h3>
          <p dir="auto" className={TEXT} data-says="entry">{seen.entry.text ?? t('companyMap.notes.decide.noText')}</p>
        </section>
        <section aria-labelledby={`${id}-this`} className="flex min-w-0 flex-col gap-1.5">
          <h3 id={`${id}-this`} className="text-label-sm font-medium text-secondary wrap-anywhere">{whereWords(t, seen)}</h3>
          <p dir="auto" className={TEXT} data-says="this">{seen.text}</p>
        </section>
      </div>
      <fieldset className="m-0 flex min-w-0 flex-col border-0 p-0" disabled={busy || isOld}>
        <legend className="mb-1 p-0 text-label font-semibold">{t('companyMap.notes.decide.which')}</legend>
        {COMPANY_NOTE_CHOICES.map((one) => {
          const { label, means } = choiceWords(t, one, seen)
          return (
            <label key={one} className="flex min-w-0 cursor-pointer items-start gap-2.5 border-t border-border py-2.5 text-label first-of-type:border-t-0 pointer-coarse:py-3.5">
              <input type="radio" name={id} value={one} checked={right === one} onChange={() => { clear(); setRight(one) }} aria-describedby={`${id}-${one}`} className="mt-1 size-4 shrink-0 accent-accent-solid" data-right={one} />
              <span className="flex min-w-0 flex-col"><span className="font-medium">{label}</span><span id={`${id}-${one}`} className="text-label-sm text-secondary wrap-anywhere">{means}</span></span>
            </label>
          )
        })}
      </fieldset>
      <Refused error={error} describe={noteProblem} />
    </SettingsDialog>
  )
}
