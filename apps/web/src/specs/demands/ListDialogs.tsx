/**
 * The dialogs about a list of demands (SCP-1): make one from files, change its name and kind, read a newer version of
 * its source, delete it with its answers, and add a demand by hand. Who may open it: `ListPeople.tsx`. SCP-7: a regulation
 * can name the official text of a public law, and the organisation's own lists (`projectId` null) are regulations.
 */
import { useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DEMAND_KINDS, DEMAND_LIMITS, DEMAND_LIST_KINDS, type CreateDemandBody, type CreateDemandListBody, type DemandList, type DemandListKind, type DemandSection, type NewDemandEditionBody } from '@nexgile/platform-client'
import { unlessGone } from '../specs-errors'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { formatDate } from '../../format'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { officialFault } from '../controls/model'
import { useLastLook } from '../components/last-look'
import { useFlag } from '../../shell/flags'
import { SpecsProblemNotice } from '../components/parts'
import { BothChanged } from '../components/SavedMeanwhile'
import { useLiveForm } from '../edit-version'
import { useOneAction } from '../hooks/useOneAction'
import { insideDemandList } from '../inside'
import { Submitter } from '../submission'
import { FilePicker, type ChosenFile } from './FilePicker'
import { PeopleField, toldOf, type ListPerson } from './ListPeople'
import { characters, demandsProblem, KIND_KEYS, LIST_KIND_KEYS, type DemandKind } from './model'
import { describedBy, FIELD, Labelled, SELECT, type DemandsClient } from './parts'

interface DialogProps {
  client: DemandsClient
  orgId: string
  projectId: string
  onClose(): void
}

const L = DEMAND_LIMITS
const focus = (id: string) => document.getElementById(id)?.focus()

function NameField({ id, value, fault, busy, onChange, autoFocus = false }: { id: string; value: string; fault: string | null; busy: boolean; onChange(name: string): void; autoFocus?: boolean }) {
  const { t } = useTranslation()
  return (
    <Labelled id={id} label={t('specs.demands.list.name')} fault={fault}>
      <input id={id} className={FIELD} dir="auto" autoComplete="off" autoFocus={autoFocus} value={value} disabled={busy} onChange={(event) => onChange(event.target.value)} {...describedBy(id, { fault })} data-demand-list-name="" />
    </Labelled>
  )
}

function KindField({ id, value, busy, onChange }: { id: string; value: DemandListKind; busy: boolean; onChange(kind: DemandListKind): void }) {
  const { t } = useTranslation()
  return (
    <Labelled id={id} label={t('specs.demands.list.kind')}>
      <select id={id} className={SELECT} value={value} disabled={busy} onChange={(event) => onChange(event.target.value as DemandListKind)} data-demand-list-kind="">
        {DEMAND_LIST_KINDS.map((k) => <option key={k} value={k}>{t(LIST_KIND_KEYS[k])}</option>)}
      </select>
    </Labelled>
  )
}

/** Where the official text of a public law is, and the day of the version that is meant (SCP-7). */
function OfficialFields({ id, url, on, fault, busy, onChange }: { id: string; url: string; on: string; fault: string | null; busy: boolean; onChange(next: { url?: string; on?: string }): void }) {
  const { t } = useTranslation()
  const hint = t('specs.controls.official.hint')
  return (
    <div className="flex min-w-0 flex-wrap gap-3">
      <Labelled id={`${id}-official`} label={t('specs.controls.official.url')} hint={hint} fault={fault} className="flex-1 basis-56">
        <input id={`${id}-official`} type="url" inputMode="url" autoComplete="off" className={FIELD} value={url} disabled={busy} onChange={(event) => onChange({ url: event.target.value })} {...describedBy(`${id}-official`, { hint, fault })} data-list-official-url="" />
      </Labelled>
      <Labelled id={`${id}-official-on`} label={t('specs.controls.official.on')}>
        <input id={`${id}-official-on`} type="date" className={SELECT} value={on} disabled={busy} onChange={(event) => onChange({ on: event.target.value })} data-list-official-on="" />
      </Labelled>
    </div>
  )
}
/** What the fields say to the API: a list of another kind has no official text, and a day alone says nothing. */
const officialBody = (kind: DemandListKind, { url, on }: { url: string; on: string }) => {
  const address = kind === 'regulation' ? url.trim() || null : null
  return { sourceUrl: address, sourceOn: address === null ? null : on || null }
}

/** What is wrong with a list's name, as an i18n key with its values. */
const nameFault = (name: string): { key: string; max: number } | null => {
  const text = name.trim()
  if (text === '') return { key: 'specs.demands.list.nameMissing', max: L.nameChars }
  return characters(text) > L.nameChars ? { key: 'specs.demands.list.nameTooLong', max: L.nameChars } : null
}

/** `me`: who makes the list is on it, also when it is for named people. `projectId` null: a list of the organisation. */
export function NewListDialog({ client, orgId, projectId, me, onClose, onMade }: Omit<DialogProps, 'projectId'> & { projectId: string | null; me: ListPerson; onMade(list: DemandList): Promise<void> }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, run } = useOneAction(demandsProblem)
  const [name, setName] = useState('')
  // the first file names the list until the person does
  const [isNamed, setNamed] = useState(false)
  const [kind, setKind] = useState<DemandListKind>(projectId === null ? 'regulation' : 'tender')
  const [official, setOfficial] = useState({ url: '', on: '' })
  const [files, setFiles] = useState<ChosenFile[]>([])
  const [people, setPeople] = useState<ListPerson[] | null>(null)
  const mayLimit = useFlag('specs.contract_scope', orgId) && projectId !== null
  const [tried, setTried] = useState(false)
  const submitter = useMemo(() => new Submitter((body: CreateDemandListBody, idempotencyKey) => (projectId === null ? client.call('specs.controlLists.create', { params: { orgId }, body }, { idempotencyKey }) : client.call('specs.demandLists.create', { params: { orgId, projectId }, body }, { idempotencyKey }))), [client, orgId, projectId])
  const shownName = isNamed || files.length === 0 ? name : Array.from(files[0]!.name.replace(/\.[A-Za-z0-9]{1,5}$/, '')).slice(0, L.nameChars).join('')
  const wrongName = nameFault(shownName)
  const nameSaid = tried && wrongName ? t(wrongName.key, { max: wrongName.max }) : null
  // SCP-7: the text of a standard may be one nobody may copy: its controls are then added by hand
  const needsFile = files.length === 0 && kind !== 'regulation'
  const wrongOfficial = kind === 'regulation' ? officialFault(official.url) : null
  const filesSaid = tried && needsFile ? t('specs.demands.files.missing') : null
  return (
    <SettingsDialog
      name="new-demand-list"
      title={t('specs.demands.new.title')}
      description={<p>{t(projectId === null ? 'specs.demands.new.introOrganisation' : 'specs.demands.new.intro')}</p>}
      busy={busy}
      wide="lg"
      scrollBody
      onClose={onClose}
      onSubmit={() => {
        setTried(true)
        if (needsFile) return void document.querySelector<HTMLElement>('[data-settings-dialog="new-demand-list"] [data-add-field="file"]')?.focus()
        if (wrongName) return focus(`${id}-name`)
        if (wrongOfficial) return focus(`${id}-official`)
        void run(async () => {
          const outcome = await submitter.submit({ name: shownName.trim(), kind, ...officialBody(kind, official), fileIds: files.map((f) => f.id), people: people === null ? null : [me.userId, ...people.map((p) => p.userId)] })
          if (outcome.kind === 'failed') throw outcome.error
          if (outcome.kind === 'done') await onMade(outcome.value)
        })
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-demand-list-make="">{t(busy ? 'specs.demands.new.busy' : 'specs.demands.new.confirm')}</PrimaryButton>
        </>
      }
    >
      <FilePicker client={client} orgId={orgId} projectId={projectId} files={files} busy={busy} fault={filesSaid} onFiles={setFiles} />
      <NameField
        id={`${id}-name`}
        value={shownName}
        fault={nameSaid}
        busy={busy}
        onChange={(value) => {
          setNamed(true)
          setName(value)
        }}
      />
      {projectId !== null && <KindField id={`${id}-kind`} value={kind} busy={busy} onChange={setKind} />}
      {kind === 'regulation' && (
        <>
          <p className="text-label-sm text-foreground/70" data-demand-list-by-hand="">{t('specs.controls.list.byHand')}</p>
          <OfficialFields id={id} {...official} fault={tried && wrongOfficial ? t(wrongOfficial.key) : null} busy={busy} onChange={(next) => setOfficial((o) => ({ ...o, ...next }))} />
        </>
      )}
      {mayLimit && <PeopleField client={client} orgId={orgId} value={people} fixed={me} busy={busy} fault={null} onChange={setPeople} />}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export function ChangeListDialog({ client, orgId, projectId, list, onStale, onClose, onSaved }: DialogProps & { list: DemandList; onStale(): void; onSaved(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, run } = useOneAction(demandsProblem)
  const { values, set, theirs } = useLiveForm(list, (l) => ({ name: l.name, kind: l.kind, url: l.sourceUrl ?? '', on: l.sourceOn ?? '' }))
  const { name, kind, ...official } = values
  const wrongName = nameFault(name)
  const wrongOfficial = kind === 'regulation' ? officialFault(official.url) : null
  return (
    <SettingsDialog
      name="change-demand-list"
      title={t('specs.demands.changeList.title')}
      busy={busy}
      wide
      onClose={onClose}
      onSubmit={() => {
        if (wrongName) return focus(`${id}-name`)
        if (wrongOfficial) return focus(`${id}-official`)
        void run(async () => {
          await client.call('specs.demandLists.update', { params: { orgId, projectId, listId: list.id }, body: { name: name.trim(), kind, ...officialBody(kind, official), revision: list.revision } }).catch(toldOf(onStale))
          onSaved()
        })
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-demand-list-save="">{t(busy ? 'specs.demands.saving' : 'specs.demands.save')}</PrimaryButton>
        </>
      }
    >
      <NameField id={`${id}-name`} value={name} fault={wrongName ? t(wrongName.key, { max: wrongName.max }) : null} busy={busy} onChange={(value) => set({ name: value })} autoFocus />
      {!list.isOrganisations && <KindField id={`${id}-kind`} value={kind} busy={busy} onChange={(value) => set({ kind: value })} />}
      {kind === 'regulation' && <OfficialFields id={id} {...official} fault={wrongOfficial ? t(wrongOfficial.key) : null} busy={busy} onChange={set} />}
      <BothChanged
        fields={[
          theirs.name !== undefined && [t('specs.demands.list.name'), theirs.name],
          theirs.kind !== undefined && [t('specs.demands.list.kind'), t(LIST_KIND_KEYS[theirs.kind])],
          theirs.url !== undefined && [t('specs.controls.official.url'), theirs.url],
          theirs.on !== undefined && [t('specs.controls.official.on'), theirs.on && formatDate(`${theirs.on}T00:00:00Z`, { timeZone: 'UTC' })],
        ]}
      />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** `filesOf` null: a list of the organisation, which is made from the organisation's own files only. */
export function NewEditionDialog({ client, orgId, projectId, filesOf, list, onClose, onStarted }: DialogProps & { filesOf: string | null; list: DemandList; onStarted(list: DemandList): void }) {
  const { t } = useTranslation()
  const { busy, problem, run } = useOneAction(demandsProblem)
  const [files, setFiles] = useState<ChosenFile[]>(() => list.files.map((f) => ({ id: f.fileId, name: f.name ?? t('specs.demands.files.hidden') })))
  const [tried, setTried] = useState(false)
  const submitter = useMemo(() => new Submitter((body: NewDemandEditionBody, idempotencyKey) => client.call('specs.demandLists.newEdition', { params: { orgId, projectId, listId: list.id }, body }, { idempotencyKey })), [client, orgId, projectId, list.id])
  return (
    <SettingsDialog
      name="new-demand-edition"
      title={t('specs.demands.edition.title', { edition: list.edition + 1 })}
      description={<p>{t('specs.demands.edition.intro')}</p>}
      busy={busy}
      wide="lg"
      scrollBody
      onClose={onClose}
      onSubmit={() => {
        setTried(true)
        if (files.length === 0) return
        void run(async () => {
          const outcome = await submitter.submit({ fileIds: files.map((f) => f.id), revision: list.revision })
          if (outcome.kind === 'failed') throw outcome.error
          if (outcome.kind === 'done') onStarted(outcome.value)
        })
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-demand-edition-start="">{t(busy ? 'specs.demands.new.busy' : 'specs.demands.edition.confirm')}</PrimaryButton>
        </>
      }
    >
      <FilePicker client={client} orgId={orgId} projectId={filesOf} files={files} busy={busy} fault={tried && files.length === 0 ? t('specs.demands.files.missing') : null} onFiles={setFiles} />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** `isOrganisations`: with it go the answers, requirements and proofs of every project that uses it. */
export function DeleteListDialog({ client, orgId, projectId, list, isOrganisations, onClose, onDeleted }: DialogProps & { list: DemandList; isOrganisations: boolean; onDeleted(): void }) {
  const { t } = useTranslation()
  const { busy, problem, run } = useOneAction(demandsProblem)
  const params = { orgId, projectId, listId: list.id }
  const read = async () =>
    isOrganisations ? ((await client.call('specs.controlLists.list', { params: { orgId } })).items.find((l) => l.list.id === list.id)?.list ?? null) : client.call('specs.demandLists.get', { params })
  const { seen, look, since } = useLastLook(list, read, insideDemandList)
  const { listed, open } = seen.counts
  return (
    <SettingsDialog
      name="delete-demand-list"
      title={t('specs.demands.delete.title', { name: list.name })}
      description={<p>{isOrganisations ? t('specs.controls.org.deleteIntro', { count: listed }) : t('specs.demands.delete.intro', { count: listed, answered: listed - open })}{list.people !== null && ` ${t('specs.demands.delete.opens')}`}</p>}
      busy={busy}
      wide
      onClose={onClose}
      onSubmit={() =>
        void run(async () => {
          await look()
          if (isOrganisations) await unlessGone(client.call('specs.controlLists.delete', { params: { orgId, listId: list.id } }))
          else await unlessGone(client.call('specs.demandLists.delete', { params }))
          onDeleted()
        })
      }
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <DangerButton type="submit" disabled={busy} aria-disabled={busy} data-demand-list-delete-confirm="">{t(busy ? 'specs.demands.delete.busy' : 'specs.demands.delete.confirm')}</DangerButton>
        </>
      }
    >
      {since}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** A demand the reading missed: with a section, its words are looked for there and stored as the file has them. */
export function AddDemandDialog({ client, orgId, projectId, listId, section, hasFiles = true, onClose, onAdded }: DialogProps & { listId: string; section: Pick<DemandSection, 'id' | 'title'> | null; hasFiles?: boolean; onAdded(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, run } = useOneAction(demandsProblem)
  const [number, setNumber] = useState('')
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [kind, setKind] = useState<DemandKind>('must')
  const [tried, setTried] = useState(false)
  useEffect(() => focus(`${id}-text`), [id])
  const submitter = useMemo(() => new Submitter((body: CreateDemandBody, idempotencyKey) => client.call('specs.demands.create', { params: { orgId, projectId, listId }, body }, { idempotencyKey })), [client, orgId, projectId, listId])
  const words = text.trim()
  const wrongText = words === '' ? t('specs.demands.add.textMissing') : characters(words) > L.textChars ? t('specs.demands.add.textTooLong', { max: L.textChars }) : null
  const wrongNumber = characters(number.trim()) > L.numberChars ? t('specs.demands.add.numberTooLong', { max: L.numberChars }) : null
  const wrongTitle = characters(title.trim()) > L.titleChars ? t('specs.demands.add.titleTooLong', { max: L.titleChars }) : null
  const textSaid = tried ? wrongText : null
  // SCP-7: a list without a file is a standard whose text nobody may copy: its place is said instead of its words
  const hint = section ? t('specs.demands.add.fromSection') : hasFiles ? null : t('specs.controls.add.placeHint')
  return (
    <SettingsDialog
      name="add-demand"
      title={section ? t('specs.demands.add.titleIn', { section: section.title }) : t('specs.demands.add.title')}
      description={section || !hasFiles ? undefined : <p>{t('specs.demands.add.intro')}</p>}
      busy={busy}
      wide="lg"
      onClose={onClose}
      onSubmit={() => {
        setTried(true)
        if (wrongText) return focus(`${id}-text`)
        if (wrongNumber) return focus(`${id}-number`)
        if (wrongTitle) return focus(`${id}-title`)
        void run(async () => {
          const outcome = await submitter.submit({ text: words, number: number.trim() || null, title: title.trim() || null, kind, sectionId: section?.id ?? null })
          if (outcome.kind === 'failed') throw outcome.error
          if (outcome.kind === 'done') onAdded()
        })
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-demand-add-confirm="">{t(busy ? 'specs.demands.saving' : 'specs.demands.add.confirm')}</PrimaryButton>
        </>
      }
    >
      <Labelled id={`${id}-text`} label={t('specs.demands.add.text')} hint={hint} fault={textSaid}>
        <textarea id={`${id}-text`} rows={4} dir="auto" className={FIELD} value={text} disabled={busy} onChange={(event) => setText(event.target.value)} {...describedBy(`${id}-text`, { hint, fault: textSaid })} data-demand-add-text="" />
      </Labelled>
      <div className="flex min-w-0 flex-wrap gap-3">
        <Labelled id={`${id}-number`} label={t('specs.demands.add.number')} fault={wrongNumber} className="flex-1 basis-32">
          <input id={`${id}-number`} dir="auto" autoComplete="off" className={FIELD} value={number} disabled={busy} onChange={(event) => setNumber(event.target.value)} {...describedBy(`${id}-number`, { fault: wrongNumber })} data-demand-add-number="" />
        </Labelled>
        <Labelled id={`${id}-title`} label={t('specs.demands.add.ownTitle')} fault={wrongTitle} className="flex-[2] basis-48">
          <input id={`${id}-title`} dir="auto" autoComplete="off" className={FIELD} value={title} disabled={busy} onChange={(event) => setTitle(event.target.value)} {...describedBy(`${id}-title`, { fault: wrongTitle })} data-demand-add-title="" />
        </Labelled>
        <Labelled id={`${id}-kind`} label={t('specs.demands.field.kind')}>
          <select id={`${id}-kind`} className={SELECT} value={kind} disabled={busy} onChange={(event) => setKind(event.target.value as DemandKind)}>
            {DEMAND_KINDS.map((k) => <option key={k} value={k}>{t(KIND_KEYS[k])}</option>)}
          </select>
        </Labelled>
      </div>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
