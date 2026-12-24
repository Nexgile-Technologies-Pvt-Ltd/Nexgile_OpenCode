/**
 * TRC-5: who keeps a knowledge file, on its row: a member, or a role, a team or somebody without an account here, and who
 * says so. People who may change files name another one, in the row's own form, or let the source's owner count again.
 * Questions about the file go to who is named (source-questions/).
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { KNOWLEDGE_OWNER_LABEL_MAX_CHARS, type KnowledgeFile, type KnowledgeOwnerBody, type Member, type PlatformClient } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { PersonInput } from '../components/PersonPicker'
import { SPECS_FIELD } from '../components/SpecsScreen'
import { useOrgPeople } from '../hooks/useOrgPeople'
import { hasOwner, ownerSaidWords, ownerWords } from './owner-model'
import { rowLine, useRowForm } from './useRowForm'

const LINK = 'rounded-sm underline underline-offset-2 disabled:opacity-60'
const NOBODY: ReadonlySet<string> = new Set()

export interface FileOwnerProps {
  file: Pick<KnowledgeFile, 'name' | 'owner'>
  client: Pick<PlatformClient, 'call'>
  orgId: string
  busy: boolean
  /** Saves it; answers why that failed, or null. Absent for people who may not change files. */
  onSet?(body: KnowledgeOwnerBody): Promise<string | null>
}

export function FileOwner({ file, client, orgId, busy, onSet }: FileOwnerProps) {
  const { t } = useTranslation()
  const { owner } = file
  const { open, setOpen, error, setError, change, said, save } = useRowForm(busy, onSet)
  if (!owner || (!hasOwner(owner) && !onSet)) return null
  const words = ownerWords(owner, t('specs.members.unnamed'))
  const by = ownerSaidWords(owner, t('specs.knowledge.someone'))
  return (
    <div className={rowLine(open || hasOwner(owner) || !!error)} data-knowledge-file-owner={owner.by ?? 'none'}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <p ref={said} tabIndex={-1} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 outline-none">
          <span className="min-w-0 wrap-anywhere" dir="auto" data-knowledge-owner="">{t(words.key, words.values)}</span>
          {by && <span className="min-w-0 break-words text-foreground/70" data-knowledge-owner-by="">{t(by.key, by.values)}</span>}
        </p>
        {onSet && !open && owner.by === 'person' && (
          <button type="button" className={LINK} disabled={busy} aria-label={t('specs.knowledge.actionOf', { action: owner.sourceName ? t('specs.knowledge.owner.undoTo', { name: owner.sourceName }) : t('specs.knowledge.owner.undo'), name: file.name })} onClick={() => void save({ owner: null })} data-knowledge-owner-undo="">
            {owner.sourceName ? t('specs.knowledge.owner.undoTo', { name: owner.sourceName }) : t('specs.knowledge.owner.undo')}
          </button>
        )}
        {onSet && !open && (
          <button
            ref={change}
            type="button"
            className={LINK}
            disabled={busy}
            aria-label={t(hasOwner(owner) ? 'specs.knowledge.owner.changeOf' : 'specs.knowledge.owner.setOf', { name: file.name })}
            onClick={() => {
              setError(null)
              setOpen(true)
            }}
            data-knowledge-owner-change=""
          >
            {t(hasOwner(owner) ? 'specs.knowledge.owner.change' : 'specs.knowledge.owner.set')}
          </button>
        )}
      </div>
      {error && !open && <p role="alert" className="text-destructive" data-knowledge-owner-error="">{error}</p>}
      {onSet && open && (
        <OwnerForm
          name={file.name}
          label={owner.userId === null ? (owner.name ?? '') : ''}
          client={client}
          orgId={orgId}
          busy={busy}
          error={error}
          onCancel={() => setOpen(false)}
          onSave={(to) => void save({ owner: to })}
        />
      )}
    </div>
  )
}

const CHOICES = { member: 'specs.knowledge.owner.form.member', label: 'specs.knowledge.owner.form.label' } as const
type Choice = keyof typeof CHOICES

interface OwnerFormProps {
  /** The file's. */
  name: string
  /** The role or team that is named now. */
  label: string
  client: Pick<PlatformClient, 'call'>
  orgId: string
  busy: boolean
  error: string | null
  onSave(owner: NonNullable<KnowledgeOwnerBody['owner']>): void
  onCancel(): void
}

function OwnerForm({ name, label, client, orgId, busy, error, onSave, onCancel }: OwnerFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const people = useOrgPeople(client, orgId)
  const [choice, setChoice] = useState<Choice>(label ? 'label' : 'member')
  const [member, setMember] = useState<Member | null>(null)
  const [words, setWords] = useState(label)
  const person = useRef<HTMLInputElement>(null)
  const next: KnowledgeOwnerBody['owner'] = choice === 'member' ? (member ? { userId: member.userId } : null) : words.trim() ? { label: words.trim() } : null
  const save = () => {
    if (!busy && next) onSave(next)
  }
  return (
    <form
      className="flex flex-col gap-3 rounded-md border border-border p-3"
      aria-label={t('specs.knowledge.owner.changeOf', { name })}
      onSubmit={(event) => {
        event.preventDefault()
        save()
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        onCancel()
      }}
      data-knowledge-owner-form=""
    >
      <fieldset className="flex flex-wrap gap-x-4 gap-y-1">
        <legend className="sr-only">{t('specs.knowledge.owner.form.who')}</legend>
        {(Object.keys(CHOICES) as Choice[]).map((c) => (
          <label key={c} className="flex items-center gap-1.5">
            <input type="radio" name={`${id}-who`} checked={choice === c} autoFocus={choice === c} disabled={busy} onChange={() => setChoice(c)} data-knowledge-owner-choice={c} />
            {t(CHOICES[c])}
          </label>
        ))}
      </fieldset>
      {choice === 'member' ? (
        <PersonInput<Member> people={people} exclude={NOBODY} busy={busy} label={t('specs.knowledge.owner.form.person')} value={member} onChange={setMember} onEnter={save} inputRef={person} />
      ) : (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-label`} className="font-medium">{t('specs.knowledge.owner.form.role')}</label>
          <input
            id={`${id}-label`}
            className={SPECS_FIELD}
            value={words}
            maxLength={KNOWLEDGE_OWNER_LABEL_MAX_CHARS}
            disabled={busy}
            aria-describedby={`${id}-role-hint`}
            onChange={(event) => setWords(event.target.value)}
            data-knowledge-owner-label=""
          />
          <p id={`${id}-role-hint`} className="text-foreground/70">{t('specs.knowledge.owner.form.roleHint')}</p>
        </div>
      )}
      {error && <p role="alert" className="text-destructive" data-knowledge-owner-error="">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <SecondaryButton onClick={onCancel} disabled={busy}>{t('specs.knowledge.cancel')}</SecondaryButton>
        <PrimaryButton type="submit" disabled={busy || !next} aria-disabled={busy || !next} data-knowledge-owner-save="">{t('specs.knowledge.owner.form.save')}</PrimaryButton>
      </div>
    </form>
  )
}
