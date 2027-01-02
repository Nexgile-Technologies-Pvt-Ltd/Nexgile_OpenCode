/**
 * **Rename** and **Delete** on the page of a spec and of a product, steering or system design document (SPC-01,
 * SPC-08): the same routes the project agent's proposals use (AGT-2.2), for a person without the agent. A spec has a
 * title only (its slug is its folder in a repository and never changes); a document also has a name, its file, which an
 * exported document keeps (409 `name_locked`). Both can be restored for 30 days from the list at the end of the page
 * Requirements ([`DeletedSpecs.tsx`](./DeletedSpecs.tsx)); a document's name stays taken so long. The buttons show only to those whose role allows them; the server checks again. On a page with the
 * menu of a document they are entries of it (PGE-2).
 */
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Pencil, Trash2 } from 'lucide-react'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useInDocumentMenu } from '../editor/document-menu'
import { useOpened } from '../../shell/opened'
import { projectAllows } from '../permissions'
import { checkNewProjectDoc, PROJECT_DOC_TITLE_MAX } from '../product-docs/NewProjectDocDialog'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { SpecsProblemNotice } from './parts'

export type ChangeableItem =
  | { of: 'spec'; id: string; title: string }
  /** `locked`: nobody can change it, such as the record of a switch-over (RPL-5); the server refuses a rename too. */
  | { of: 'document'; id: string; title: string; name: string; locked?: boolean }

export interface ItemActionsProps {
  client: SpecsClient
  orgId: string
  project: Pick<SpecProjectDetail, 'allowed'>
  item: ChangeableItem
  showIcons?: boolean
  /** After a rename: the document's name as it is now (null for a spec, whose address stays). */
  onRenamed(name: string | null): void
  onDeleted(): void
}

const FIELD = 'h-9 rounded-md border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-70'

export function ItemActions({ client, orgId, project, item, showIcons = item.of === 'spec', onRenamed, onDeleted }: ItemActionsProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState<'rename' | 'delete' | null>(null)
  const mayRename = projectAllows(project, 'document.edit') && !(item.of === 'document' && item.locked)
  const mayDelete = projectAllows(project, 'spec.delete')
  const isInMenu = useInDocumentMenu('item-actions', [
    mayRename && { id: 'rename', group: 'place', order: 10, icon: Pencil, label: t('specs.itemActions.rename.open'), data: { 'data-item-rename': item.of }, onSelect: () => setOpen('rename') },
    mayDelete && { id: 'delete', group: 'danger', icon: Trash2, danger: true, label: t(item.of === 'spec' ? 'specs.itemActions.delete.spec' : 'specs.itemActions.delete.document'), data: { 'data-item-delete': item.of }, onSelect: () => setOpen('delete') },
  ])
  if (!mayRename && !mayDelete) return null
  return (
    <>
      {mayRename && !isInMenu && (
        <SecondaryButton className="h-7 px-2" onClick={() => setOpen('rename')} data-item-rename={item.of}>
          {showIcons && <Pencil aria-hidden className="size-3.5 shrink-0" />}
          {t('specs.itemActions.rename.open')}
        </SecondaryButton>
      )}
      {mayDelete && !isInMenu && (
        <SecondaryButton className="h-7 px-2" onClick={() => setOpen('delete')} data-item-delete={item.of}>
          {showIcons && <Trash2 aria-hidden className="size-3.5 shrink-0" />}
          {t('specs.itemActions.delete.open')}
        </SecondaryButton>
      )}
      {open === 'rename' && (
        <RenameItemDialog
          client={client}
          orgId={orgId}
          item={item}
          onClose={() => setOpen(null)}
          onRenamed={(name) => {
            setOpen(null)
            onRenamed(name)
          }}
        />
      )}
      {open === 'delete' && <DeleteItemDialog client={client} orgId={orgId} item={item} onClose={() => setOpen(null)} onDeleted={onDeleted} />}
    </>
  )
}

function useOpen() {
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  return open
}

interface DialogProps {
  client: SpecsClient
  orgId: string
  item: ChangeableItem
  onClose(): void
}

export function RenameItemDialog({ client, orgId, item, onClose, onRenamed }: DialogProps & { onRenamed(name: string | null): void }) {
  const { t } = useTranslation()
  const id = useId()
  // what the person changed is told from what stood here when the dialog opened: what somebody else changed meanwhile stays
  const [opened] = useState(item)
  const { send } = useOpened({ title: item.title, name: item.of === 'document' ? item.name : '' })
  const [title, setTitle] = useState(item.title)
  const [name, setName] = useState(item.of === 'document' ? item.name : '')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const open = useOpen()
  // the rules of a new document's title and name; a spec has no name to check
  const check = () => checkNewProjectDoc({ kind: 'product', title, name }).filter((fault) => fault.field === 'title' || item.of === 'document')
  const faults = touched ? check() : []
  const wordsOf = (field: 'title' | 'name') => {
    const fault = faults.find((f) => f.field === field)
    if (fault) return t(fault.key, fault.values)
    return field === 'name' && problem?.field === 'name' ? t(problem.key, problem.values) : null
  }
  const titleError = wordsOf('title')
  const nameError = wordsOf('name')
  const formProblem = problem && !(problem.field === 'name' && item.of === 'document') ? problem : null

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (busy) return
    setTouched(true)
    if (check().length > 0) return
    const body = {
      ...(title.trim() !== opened.title ? { title: title.trim() } : {}),
      ...(opened.of === 'document' && name !== opened.name ? { name } : {}),
    }
    if (Object.keys(body).length === 0) {
      onClose()
      return
    }
    setBusy(true)
    setProblem(null)
    try {
      if (item.of === 'spec') await send((was) => client.call('specs.specs.update', { params: { orgId, specId: item.id }, body: { title: title.trim(), was: { title: was.title } } }))
      else await send((from) => client.call('specs.projectDocs.update', { params: { orgId, documentId: item.id }, body: { ...body, from } }))
      if (open.current) onRenamed(body.name ?? null)
    } catch (error) {
      if (!open.current) return
      setProblem(specsProblem(error))
      setBusy(false)
    }
  }

  return (
    <SettingsDialog
      name="rename-item"
      title={t(item.of === 'spec' ? 'specs.itemActions.rename.spec' : 'specs.itemActions.rename.document')}
      description={t(item.of === 'spec' ? 'specs.itemActions.rename.specIntro' : 'specs.itemActions.rename.documentIntro')}
      busy={busy}
      onClose={onClose}
      onSubmit={(event) => void submit(event)}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-item-rename-save="">
            {t(busy ? 'specs.itemActions.rename.saving' : 'specs.itemActions.rename.save')}
          </PrimaryButton>
        </>
      }
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-title`} className="text-label-sm font-medium">{t('specs.productDocs.new.title')}</label>
        <input
          id={`${id}-title`}
          name="title"
          autoFocus
          autoComplete="off"
          maxLength={PROJECT_DOC_TITLE_MAX + 20}
          value={title}
          disabled={busy}
          aria-invalid={titleError ? true : undefined}
          aria-describedby={titleError ? `${id}-title-error` : undefined}
          onChange={(event) => setTitle(event.target.value)}
          className={`${FIELD} ${titleError ? 'border-destructive' : 'border-border'}`}
        />
        {titleError && <p id={`${id}-title-error`} className="text-label-sm text-destructive">{titleError}</p>}
      </div>
      {item.of === 'document' && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-name`} className="text-label-sm font-medium">{t('specs.productDocs.new.name')}</label>
          <input
            id={`${id}-name`}
            name="name"
            autoComplete="off"
            spellCheck={false}
            maxLength={84}
            value={name}
            disabled={busy}
            aria-invalid={nameError ? true : undefined}
            aria-describedby={[`${id}-name-hint`, nameError ? `${id}-name-error` : null].filter(Boolean).join(' ')}
            onChange={(event) => {
              setName(event.target.value)
              if (problem?.field === 'name') setProblem(null)
            }}
            className={`${FIELD} font-mono ${nameError ? 'border-destructive' : 'border-border'}`}
          />
          <p id={`${id}-name-hint`} className="break-all text-label-sm text-foreground/70">{t('specs.productDocs.new.nameHint', { file: `${name || 'name'}.md` })}</p>
          {nameError && <p id={`${id}-name-error`} className="text-label-sm text-destructive">{nameError}</p>}
        </div>
      )}
      <SpecsProblemNotice problem={formProblem} onRetry={formProblem?.retryable ? () => void submit() : undefined} retrying={busy} />
    </SettingsDialog>
  )
}

export function DeleteItemDialog({ client, orgId, item, onClose, onDeleted }: DialogProps & { onDeleted(): void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const open = useOpen()

  async function remove() {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      if (item.of === 'spec') await client.call('specs.specs.delete', { params: { orgId, specId: item.id } })
      else await client.call('specs.projectDocs.delete', { params: { orgId, documentId: item.id } })
      if (open.current) onDeleted()
    } catch (error) {
      if (!open.current) return
      const found = specsProblem(error)
      // deleted meanwhile (another tab, another person): it is gone either way
      if (found.gone) {
        onDeleted()
        return
      }
      setProblem(found)
      setBusy(false)
    }
  }

  return (
    <SettingsDialog
      name="delete-item"
      title={t(item.of === 'spec' ? 'specs.itemActions.delete.spec' : 'specs.itemActions.delete.document')}
      description={<span>{t('specs.itemActions.delete.question', { title: item.title })}</span>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void remove()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy} autoFocus>{t('specs.project.cancel')}</SecondaryButton>
          <DangerButton type="submit" disabled={busy} aria-disabled={busy} data-item-delete-confirm="">
            {t(busy ? 'specs.itemActions.delete.deleting' : 'specs.itemActions.delete.open')}
          </DangerButton>
        </>
      }
    >
      <p className="text-label-sm text-foreground/70">{t(item.of === 'spec' ? 'specs.itemActions.delete.specEffect' : 'specs.itemActions.delete.documentEffect')}</p>
      <SpecsProblemNotice problem={problem} onRetry={problem?.retryable ? () => void remove() : undefined} retrying={busy} />
    </SettingsDialog>
  )
}
