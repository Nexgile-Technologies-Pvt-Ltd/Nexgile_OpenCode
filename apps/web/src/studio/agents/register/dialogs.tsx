/**
 * What a person notes about agents, for one or for many at once (LIB-1): the folder, the tags and who answers. When somebody else noted
 * something meanwhile, nothing is written: the dialog says who it was, the list is read again, and a second press is about what is there now.
 */
import { useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { registryKeyOf, STUDIO_REGISTRY_LIMITS as L, type Member, type StudioOwnerInput, type StudioRegistryItem, type StudioRegistryList, type StudioRegistryNote, type StudioRegistryRef } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { RequestError } from '../../../notifications/RequestError'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { PersonInput, type PeopleLoad } from '../../../specs/components/PersonPicker'
import { loadOrgPeople } from '../../../specs/org-people'
import { useRead } from '../../changes/use-read'
import type { StudioClient } from '../../home-store'
import { useOnce } from '../../once'
import { FIELD, LABEL, useStep } from '../../release/parts'
import { conflictOf, nameOfItem, ownerWords, registryProblem } from './registry-words'

type Choices = Pick<StudioRegistryList['choices'], 'folders' | 'tags' | 'owners'>

export interface NoteDialogProps {
  client: StudioClient
  orgId: string
  /** The agents that it is about, as the page shows them now. */
  items: readonly StudioRegistryItem[]
  choices: Choices
  /** Something was written, or somebody else was faster: read again. */
  onChanged(): void
  /** Somebody else was faster, and the person reads it now. */
  onTold(): void
  /** It is written, and so many are different now. */
  onDone(changed: number): void
  onClose(): void
}

const refOf = (item: StudioRegistryItem): StudioRegistryRef => (item.kind === 'own' ? { projectId: item.agent.project.id, agent: item.agent.id, revision: item.revision } : { outsideId: item.outside.id, revision: item.revision })

/** `items` or `names`: the agents that the request was about, `names` by their file. */
export function Refused({ error, items, names }: { error: unknown; items?: readonly StudioRegistryItem[]; names?: ReadonlyMap<string, string> }) {
  const { t } = useTranslation()
  if (error === null) return null
  const problem = registryProblem(t, error, items, names)
  if ('text' in problem) return <Notice><p data-registry-refused="">{problem.text}</p></Notice>
  return problem.silent ? null : <RequestError problem={problem} />
}

/** Sends one note about all of `items`, and once more with the same key when the answer got lost. */
function useNote({ client, orgId, items, onChanged, onTold, onDone, onClose }: NoteDialogProps) {
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, registryProblem)
  const send = (change: Omit<StudioRegistryNote, 'agents'> | (() => Promise<Omit<StudioRegistryNote, 'agents'>>)) => void run('note', async ({ isThere }) => {
    let changed = 0
    try {
      const body = { agents: items.map(refOf), ...(typeof change === 'function' ? await change() : change) }
      ;({ changed } = await once(body, (idempotencyKey) => client.call('studio.registry.note', { params: { orgId }, body }, { idempotencyKey })))
    } catch (caught) {
      if (conflictOf(caught)?.reason === 'changed') {
        onTold()
        onChanged()
      }
      throw caught
    }
    onChanged()
    onDone(changed)
    if (isThere()) onClose()
  })
  return { busy: busy !== null, error, send, once }
}

function NoteForm({ name, title, items, busy, error, onClose, onSend, button, children }: Pick<NoteDialogProps, 'items' | 'onClose'> & { name: string; title: string; busy: boolean; error: unknown; onSend(): void; button?: string; children: ReactNode }) {
  const { t } = useTranslation()
  return (
    <SettingsDialog
      name={name} title={title} busy={busy} onClose={onClose} onSubmit={onSend}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy}>{busy ? t('studio.registry.note.busy') : button ?? t('studio.registry.note.save')}</PrimaryButton></>}
    >
      <p dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-note-about={items.length}>{items.length === 1 ? t('studio.registry.note.aboutOne', { agent: nameOfItem(items[0]!) }) : t('studio.registry.note.about', { count: items.length, number: formatNumber(items.length) })}</p>
      <Refused error={error} items={items} />
      {children}
    </SettingsDialog>
  )
}

/** What all of them have, or undefined when they differ. */
const inCommon = <T,>(items: readonly StudioRegistryItem[], of: (item: StudioRegistryItem) => T): T | undefined => {
  const [first, ...more] = items.map(of)
  return more.every((one) => one === first) ? first : undefined
}

const [NO_FOLDER, NEW_FOLDER] = ['none', 'new']

export function FolderDialog(props: NoteDialogProps) {
  const { t } = useTranslation()
  const { client, orgId, items, choices: { folders } } = props
  const id = useId()
  const now = inCommon(items, ({ folder }) => folder?.id ?? NO_FOLDER)
  const [folder, setFolder] = useState(() => (now !== undefined && now !== NO_FOLDER ? now : folders.length === 0 ? NEW_FOLDER : ''))
  const [name, setName] = useState('')
  const [missing, setMissing] = useState<'folder' | 'name' | null>(null)
  const { busy, error, send, once } = useNote(props)
  /** Made with a press whose note was refused: the next press puts them in there. */
  const made = useRef<{ name: string; id: string } | null>(null)
  const isFull = folders.length >= L.folders
  const onSend = () => {
    const without = folder === '' ? 'folder' : folder === NEW_FOLDER && name.trim() === '' ? 'name' : null
    setMissing(without)
    if (without) return
    send(async () => {
      if (folder !== NEW_FOLDER) return { folder: folder === NO_FOLDER ? null : folder }
      const body = { name: name.trim() }
      if (made.current?.name !== body.name) made.current = { ...body, id: (await once(body, (idempotencyKey) => client.call('studio.registry.makeFolder', { params: { orgId }, body }, { idempotencyKey }))).id }
      return { folder: made.current.id }
    })
  }
  return (
    <NoteForm {...props} name="registry-folder" title={t('studio.registry.note.folder')} busy={busy} error={error} onSend={onSend}>
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-folder`} className={LABEL}>{t('studio.registry.folder')}</label>
        <select id={`${id}-folder`} autoFocus value={folder} disabled={busy} aria-invalid={missing === 'folder' || undefined} aria-describedby={missing === 'folder' ? `${id}-missing` : undefined} onChange={(event) => { setFolder(event.target.value); setMissing(null) }} className={`${FIELD} h-9 w-full`} data-note-folder="">
          <option value="" disabled>{t('studio.registry.note.chooseFolder')}</option>
          {folders.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
          {!isFull && <option value={NEW_FOLDER}>{t('studio.registry.note.newFolder')}</option>}
          <option value={NO_FOLDER}>{t('studio.registry.folders.none')}</option>
        </select>
        {missing === 'folder' && <p id={`${id}-missing`} className="text-label-sm text-destructive">{t('studio.registry.note.chooseFolder')}</p>}
      </div>
      {folder === NEW_FOLDER && <TextField id={`${id}-name`} label={t('studio.registry.folders.name')} value={name} maxLength={L.name} dir="auto" autoComplete="off" disabled={busy} error={missing === 'name' ? t('studio.registry.folders.nameMissing') : null} onChange={(event) => { setName(event.target.value); setMissing(null) }} />}
    </NoteForm>
  )
}

/** "pilot, customer data" is two tags. Each of them once. */
export function tagsOf(typed: string): string[] {
  const tags = new Map(typed.split(/[,;\n]/).map((tag) => tag.replace(/\s+/g, ' ').trim()).filter(Boolean).map((tag) => [registryKeyOf(tag), tag]))
  return [...tags.values()]
}

export function TagDialog(props: NoteDialogProps) {
  const { t } = useTranslation()
  const { items, choices: { tags: known }, onClose } = props
  const id = useId()
  const [typed, setTyped] = useState('')
  const [taken, setTaken] = useState<ReadonlySet<string>>(new Set())
  const [wrong, setWrong] = useState<string | null>(null)
  const { busy, error, send } = useNote(props)
  const has = new Map<string, { tag: string; count: number }>()
  for (const { tags } of items) for (const tag of tags) has.set(registryKeyOf(tag), { tag, count: (has.get(registryKeyOf(tag))?.count ?? 0) + 1 })
  const onSend = () => {
    const addTags = tagsOf(typed)
    const long = addTags.find((tag) => tag.length > L.tag)
    if (long !== undefined) return setWrong(t('studio.registry.note.tagLong', { max: L.tag }))
    if (addTags.length > L.tags) return setWrong(t('studio.registry.refused.tags', { max: L.tags }))
    const takeTags = [...taken].flatMap((key) => has.get(key)?.tag ?? [])
    if (addTags.length + takeTags.length === 0) return typed.trim() === '' && has.size > 0 ? onClose() : setWrong(t('studio.registry.note.tagMissing'))
    send({ addTags, takeTags })
  }
  const flip = (key: string) => setTaken((before) => new Set(before.has(key) ? [...before].filter((one) => one !== key) : [...before, key]))
  return (
    <NoteForm {...props} name="registry-tags" title={items.length === 1 ? t('studio.registry.note.tags') : t('studio.registry.note.tag')} busy={busy} error={error} onSend={onSend}>
      <TextField id={`${id}-tag`} label={t('studio.registry.note.newTags')} hint={t('studio.registry.note.tagsHint')} list={`${id}-known`} value={typed} maxLength={L.tags * (L.tag + 2)} dir="auto" autoFocus autoComplete="off" disabled={busy} error={wrong} onChange={(event) => { setTyped(event.target.value); setWrong(null) }} data-note-tag="" />
      <datalist id={`${id}-known`}>{known.map(({ tag }) => <option key={tag} value={tag} />)}</datalist>
      {has.size > 0 && (
        <fieldset className="flex min-w-0 flex-col gap-2" disabled={busy}>
          <legend className={LABEL}>{t('studio.registry.note.hasTags')}</legend>
          <ul role="list" className="flex min-w-0 flex-wrap gap-2" data-note-has={has.size}>
            {[...has].map(([key, { tag, count }]) => {
              const isTaken = taken.has(key)
              return (
                <li key={key} className="min-w-0 max-w-full">
                  <button type="button" aria-pressed={isTaken} aria-label={t(isTaken ? 'studio.registry.note.keepTag' : 'studio.registry.note.takeTag', { tag })} onClick={() => flip(key)} className={`inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full border px-3 py-1 text-label-sm outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent ${isTaken ? 'border-destructive/40 text-destructive line-through' : 'border-border bg-raised'}`} data-take-tag={tag}>
                    <span dir="auto" className="min-w-0 wrap-anywhere">{tag}</span>
                    {items.length > 1 && <span className="shrink-0 text-secondary">{formatNumber(count)}</span>}
                    <X aria-hidden="true" className="size-3.5 shrink-0" />
                  </button>
                </li>
              )
            })}
          </ul>
        </fieldset>
      )}
    </NoteForm>
  )
}

/** The people of the organisation, read once for each dialog. */
export function useOrgPeople(client: StudioClient, orgId: string, isWanted = true): PeopleLoad {
  const { value, error, again } = useRead(useMemo(() => (isWanted ? () => loadOrgPeople(client, orgId) : null), [client, orgId, isWanted]))
  return value ? { status: 'ready', value } : error !== null ? { status: 'error', error, again } : { status: 'loading' }
}

export type OwnerKind = 'person' | 'role' | 'nobody'
export interface OwnerDraft {
  kind: OwnerKind
  person: Pick<Member, 'userId' | 'displayName' | 'email'> | null
  role: string
}
const NOBODY_LEFT_OUT: ReadonlySet<string> = new Set()
const KINDS: Readonly<Record<OwnerKind, string>> = { person: 'studio.registry.owner.person', role: 'studio.registry.owner.role', nobody: 'studio.registry.owner.nobody' }

/** Undefined: it is not complete yet. */
export const ownerInput = ({ kind, person, role }: OwnerDraft): StudioOwnerInput | null | undefined =>
  kind === 'nobody' ? null : kind === 'person' ? (person ? { kind, id: person.userId } : undefined) : role.trim() === '' ? undefined : { kind, name: role.trim() }

/** A person of the organisation, a role that it names, or nobody. */
export function OwnerFields({ people, value, roles, isMissing, disabled, onChange }: { people: PeopleLoad; value: OwnerDraft; roles: readonly string[]; isMissing: boolean; disabled: boolean; onChange(next: OwnerDraft): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <fieldset className="flex min-w-0 flex-col gap-3" disabled={disabled}>
      <legend className={`${LABEL} mb-1`}>{t('studio.registry.owner.label')}</legend>
      <div className="flex min-w-0 flex-wrap gap-x-5 gap-y-2">
        {(Object.keys(KINDS) as OwnerKind[]).map((kind) => (
          <label key={kind} className="inline-flex min-h-6 items-center gap-2 text-label-sm">
            <input type="radio" name={`${id}-kind`} value={kind} checked={value.kind === kind} onChange={() => onChange({ ...value, kind })} className="size-4 shrink-0" />{t(KINDS[kind])}
          </label>
        ))}
      </div>
      {value.kind === 'person' && <PersonInput people={people as PeopleLoad<Pick<Member, 'userId' | 'displayName' | 'email'>>} exclude={NOBODY_LEFT_OUT} busy={disabled} label={t('studio.registry.owner.name')} value={value.person} onChange={(person) => onChange({ ...value, person })} problem={isMissing ? t('studio.registry.owner.personMissing') : undefined} />}
      {value.kind === 'role' && (
        <>
          <TextField id={`${id}-role`} label={t('studio.registry.owner.roleName')} hint={t('studio.registry.owner.roleHint')} list={`${id}-roles`} value={value.role} maxLength={L.role} dir="auto" autoComplete="off" error={isMissing ? t('studio.registry.owner.roleMissing') : null} onChange={(event) => onChange({ ...value, role: event.target.value })} data-owner-role="" />
          <datalist id={`${id}-roles`}>{roles.map((role) => <option key={role} value={role} />)}</datalist>
        </>
      )}
    </fieldset>
  )
}
export const rolesOf = ({ owners }: Pick<Choices, 'owners'>): string[] => owners.flatMap(({ owner }) => (owner.kind === 'role' ? [owner.name] : []))

export function OwnerDialog(props: NoteDialogProps) {
  const { t } = useTranslation()
  const { client, orgId, items, choices } = props
  const people = useOrgPeople(client, orgId)
  const now = inCommon(items, ({ owner }) => (owner === null ? null : ownerWords(t, owner)))
  const owner = now === undefined ? null : items[0]!.owner
  const [draft, setDraft] = useState<OwnerDraft>(() => ({ kind: owner?.kind ?? 'person', person: owner?.kind === 'person' ? { userId: owner.id, displayName: owner.name, email: null } : null, role: owner?.kind === 'role' ? owner.name : '' }))
  const [isMissing, setMissing] = useState(false)
  const { busy, error, send } = useNote(props)
  const onSend = () => {
    const next = ownerInput(draft)
    setMissing(next === undefined)
    if (next !== undefined) send({ owner: next })
  }
  return (
    <NoteForm {...props} name="registry-owner" title={t('studio.registry.note.owner')} busy={busy} error={error} onSend={onSend}>
      <OwnerFields people={people} value={draft} roles={rolesOf(choices)} isMissing={isMissing} disabled={busy} onChange={(next) => { setDraft(next); setMissing(false) }} />
      <p className="text-label-sm text-secondary">{t('studio.registry.owner.about')}</p>
    </NoteForm>
  )
}

export type NoteKind = 'folder' | 'tags' | 'owner'
const DIALOGS: Readonly<Record<NoteKind, (props: NoteDialogProps) => ReactNode>> = { folder: FolderDialog, tags: TagDialog, owner: OwnerDialog }
const seenOf = (items: readonly StudioRegistryItem[]): string => JSON.stringify(items.map(refOf))

/**
 * The page reads its agents again by itself. The dialog goes on with what the person saw when it opened, so the service notices when somebody
 * else was faster. Once the person was told, it goes on with what is there now.
 */
export function NoteDialog({ kind, items, ...props }: Omit<NoteDialogProps, 'onTold'> & { kind: NoteKind }) {
  const [seen, setSeen] = useState(items)
  const [isTold, setTold] = useState(false)
  if (isTold && seenOf(items) !== seenOf(seen)) {
    setTold(false)
    setSeen(items)
  }
  const Dialog = DIALOGS[kind]
  return <Dialog {...props} items={seen} onTold={() => setTold(true)} />
}
