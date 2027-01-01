/**
 * What a person does with a project as a whole (#1684): name it, begin another one with its files, delete it. A project that is full goes on
 * as a new one, and an organisation that has all the projects it can have deletes one that nobody needs.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { Suspense, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Copy, Ellipsis, FileDown, FileUp, Pencil, ScrollText, Store, Trash2, UsersRound } from 'lucide-react'
import { DropdownMenuItem, DropdownMenuSeparator } from '@radix-ui/react-dropdown-menu'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { STUDIO_PROJECT_LIMITS as L, type StudioProject } from '@nexgile/platform-client'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { formatNumber } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { navigateShell, wayFromHere } from '../../shell/router'
import { focusMenuButton, menuRow, SpecMenu } from '../../specs/components/SpecMenu'
import type { StudioClient } from '../home-store'
import { usePress } from '../meanwhile'
import { useOnce } from '../once'
import { studioProjectPath } from '../paths'
import { WordsField } from '../release/parts'
import { studioProblem, untilGone } from '../studio-errors'
import { useLibraryWords } from '../texts/library-words'
import { UnitField } from '../units/Belongs'
import type { UnitId } from '../units/unit-words'
import { nameOf, textOf } from './name'
import { useOpened, writtenMeanwhile } from '../opened'

/** Few people need these, so they are loaded when somebody asks for them. */
const PutInDialog = lazyPart(() => import('../store/PutInDialog').then(({ PutInDialog: dialog }) => ({ default: dialog })))
const SaveAsFileDialog = lazyPart(() => import('../as-file/SaveAsFileDialog').then(({ SaveAsFileDialog: dialog }) => ({ default: dialog })))
const TakeInDialog = lazyPart(() => import('../as-file/TakeInDialog').then(({ TakeInDialog: dialog }) => ({ default: dialog })))
const ProjectTextsDialog = lazyPart(() => import('../texts/ProjectTextsDialog').then(({ ProjectTextsDialog: dialog }) => ({ default: dialog })))

export type ProjectAction = 'describe' | 'texts' | 'members' | 'copy' | 'saveAsFile' | 'takeIn' | 'putIn' | 'delete'

export interface ProjectMenuProps {
  client: StudioClient
  orgId: string
  orgSlug: string
  project: StudioProject
  /** The version that the page shows: the copy begins with it. */
  version: number
  files: PackageFiles
  /** The project is another one now, or gone: the page reads it again. */
  onChanged(): Promise<void>
}
/** The one that is a page of its own. The others open a dialog. */
export type DialogAction = Exclude<ProjectAction, 'members'>

interface About {
  title: string
  description: string
}

/** The name and the description, for a project that is there or for its copy. `send` also gets what stood in the fields when the dialog opened. */
function AboutDialog({ name, heading, text, button, title: first, description: before, children, send, onClose }: {
  name: string; heading: string; text?: string; button: string; title: string; description: string; children?(busy: boolean): ReactNode; send(about: About, opened: About): Promise<void>; onClose(): void
}) {
  const { t } = useTranslation()
  const { opened, heard } = useOpened<About>({ title: first, description: before })
  const [title, setTitle] = useState(first)
  const [description, setDescription] = useState(before)
  const [isMissing, setIsMissing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const field = useRef<HTMLInputElement>(null)
  const press = usePress()
  const submit = async () => {
    const wanted = nameOf(title)
    if (busy) return
    setIsMissing(wanted === '')
    if (wanted === '') return field.current?.focus()
    const now = press()
    setBusy(true)
    setError(null)
    try {
      await send({ title: wanted, description: textOf(description) }, opened)
    } catch (caught) {
      heard(caught)
      setError(caught)
      setBusy(false)
      now.failed(caught)
    }
  }
  const problem = error === null ? null : studioProblem(error)
  return (
    <SettingsDialog
      name={name} title={heading} wide busy={busy} onClose={onClose} onSubmit={() => void submit()}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy}>{button}</PrimaryButton></>}
    >
      {text && <p className="text-label-sm text-secondary">{text}</p>}
      <TextField
        ref={field} id="studio-project-title" label={t('studio.projects.title')} hint={t('studio.projects.titleHint')} value={title} maxLength={L.title} dir="auto" autoFocus autoComplete="off"
        error={isMissing ? t('studio.projects.titleMissing') : null} onChange={(event) => { setTitle(event.target.value); setIsMissing(false) }}
      />
      <WordsField name="project-description" label={t('studio.project.about.description')} hint={t('studio.project.about.descriptionHint')} value={description} maxLength={L.description} onChange={setDescription} disabled={busy} />
      {children?.(busy)}
      {problem && !problem.silent && <RequestError problem={problem} />}
    </SettingsDialog>
  )
}

export function ProjectDialog({ action, onClose, client, orgId, orgSlug, project, version, files, onChanged }: ProjectMenuProps & { action: DialogAction; onClose(): void }) {
  const { t } = useTranslation()
  const once = useOnce()
  const press = usePress()
  /** Where a copy belongs. Undefined: the person did not say it. */
  const [unitId, setUnitId] = useState<UnitId | undefined>(undefined)
  const params = { orgId, projectId: project.id }
  const { title, description } = project
  switch (action) {
    case 'describe':
      return (
        <AboutDialog
          name="studio-describe-project" heading={t('studio.project.about.heading')} button={t('studio.project.about.save')} title={title} description={description} onClose={onClose}
          send={async (about, opened) => {
            // Only what the person changed: somebody else may have written the other one meanwhile, and the page behind the dialog may show that already
            const body = { ...(about.title !== opened.title && { title: about.title }), ...(about.description !== opened.description && { description: about.description }) }
            if (Object.keys(body).length > 0) {
              try {
                await client.call('studio.projects.update', { params, body: { ...body, was: opened } })
              } catch (caught) {
                // the page behind the dialog is old
                if (writtenMeanwhile(caught)) void onChanged()
                throw caught
              }
              await onChanged()
            }
            onClose()
          }}
        />
      )
    case 'copy':
      return (
        <AboutDialog
          name="studio-copy-project" heading={t('studio.project.copy.heading')} text={`${t('studio.project.copy.text', { version })}${project.access === 'people' ? ` ${t('studio.access.copy')}` : ''}`} button={t('studio.projects.make')}
          title={startOf(t('studio.project.copy.name', { name: title }), L.title)} description={description} onClose={onClose}
          send={async (about) => {
            const go = wayFromHere()
            const body = { ...about, message: t('studio.project.copy.message', { name: title, version }), from: { projectId: project.id, version }, ...(unitId !== undefined && { unitId }) }
            const { id } = await once(body, (idempotencyKey) => client.call('studio.projects.create', { params: { orgId }, body }, { idempotencyKey }))
            onClose()
            go(studioProjectPath(orgSlug, id))
          }}
        >
          {(busy) => <UnitField client={client} from={project.unit?.id} value={unitId} onChange={setUnitId} disabled={busy} hint={t('studio.unit.belongs.hint')} />}
        </AboutDialog>
      )
    case 'texts':
      return <Suspense><ProjectTextsDialog client={client} project={project} files={files} onTaken={onChanged} onClose={onClose} /></Suspense>
    case 'saveAsFile':
      return <Suspense><SaveAsFileDialog project={project} version={version} onClose={onClose} /></Suspense>
    case 'takeIn':
      return <Suspense><TakeInDialog client={client} project={project} version={version} files={files} onChanged={onChanged} onClose={onClose} /></Suspense>
    case 'putIn':
      return <Suspense><PutInDialog client={client} project={project} version={version} onClose={onClose} /></Suspense>
    case 'delete':
      return (
        <ConfirmDialog
          name="studio-delete-project" title={t('studio.project.delete.heading', { name: title })} description={project.branch && project.branch.count > 1 ? <><p className="font-medium">{t('studio.branches.deleteAll', { number: formatNumber(project.branch.count) })}</p><p>{t('studio.project.delete.text')}</p></> : t('studio.project.delete.text')} confirmLabel={t('studio.project.delete.button')} busyLabel={t('studio.project.delete.busy')} danger
          describe={studioProblem} onClose={onClose}
          onConfirm={() => press().watch((async () => {
            await untilGone(client.call('studio.projects.delete', { params: { orgId, projectId: project.branch?.main ?? project.id } }))
            onClose()
            await onChanged()
          })())}
        />
      )
  }
}

/** `actions`: what the person may do. Without any there is no menu. `action`: whose dialog is open, which a button on another part of the page can open too. */
export function ProjectMenu({ actions, action, onAction, ...props }: ProjectMenuProps & { actions: readonly ProjectAction[]; action: DialogAction | null; onAction(action: DialogAction | null): void }) {
  const { t } = useTranslation()
  const library = useLibraryWords(props.orgId)
  const entry = (name: ProjectAction, Icon: typeof Copy, label: string, colour = '') => actions.includes(name) && (
    <DropdownMenuItem
      className={`${menuRow} ${colour}`} data-project-action={name}
      onSelect={(event) => {
        if (name === 'members') return navigateShell(studioProjectPath(props.orgSlug, props.project.id, 'members'))
        focusMenuButton(event)
        onAction(name)
      }}
    >
      <Icon aria-hidden="true" className="size-4 shrink-0" />{label}
    </DropdownMenuItem>
  )
  if (actions.length === 0 && !action) return null
  return (
    <>
      <SpecMenu label={t('studio.project.menu')} icon={Ellipsis} align="end">
        {entry('describe', Pencil, t('studio.project.about.heading'))}
        {entry('texts', ScrollText, t(library.title))}
        {entry('members', UsersRound, t('studio.access.menu'))}
        {entry('copy', Copy, t('studio.project.copy.heading'))}
        {entry('saveAsFile', FileDown, t('studio.asFile.save.title'))}
        {entry('takeIn', FileUp, t('studio.asFile.take.menu'))}
        {entry('putIn', Store, t('studio.store.putIn.menu'))}
        {actions.includes('delete') && actions.length > 1 && <DropdownMenuSeparator className="mx-2 my-1 h-px bg-border" />}
        {entry('delete', Trash2, t('studio.project.delete.menu'), 'text-destructive! data-[highlighted]:bg-destructive/10!')}
      </SpecMenu>
      {action && <ProjectDialog {...props} action={action} onClose={() => onAction(null)} />}
    </>
  )
}
