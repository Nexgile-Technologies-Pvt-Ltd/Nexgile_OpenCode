/**
 * KNW-3: makes something that only its person sees a page or a file of the project like any other. They choose where it goes: into the
 * files, or, for a page, among the requirements. What the server asks for on the way stands here too: another name when one is taken
 * there, and why the personal data in a page is kept (DSI-6), as more people read it from now on.
 */
import { useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PERSONAL_DATA_REASON_MAX_CHARS, PERSONAL_DATA_REASON_MIN_CHARS, type FeatureTreeNode, type KnowledgeFile, type KnowledgeFolder, type PersonalDataCount, type PlatformClient, type PrivatePublished } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton, TextField } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { codeOf } from '../../../shell/errors'
import { CardChoice } from '../../components/CardChoice'
import { SkeletonRows, SpecsProblemNotice } from '../../components/parts'
import { useSending } from '../../contents/useSending'
import { foundOf, foundWords } from '../../personal-data/model'
import type { SpecsProblem } from '../../specs-errors'
import { nameOf, nameParts } from '../name-model'
import { PlaceList } from '../PlaceList'
import { foldersOfProject, pagesFor, privateProblem } from './model'

type Client = Pick<PlatformClient, 'call'>
type Where = 'knowledge' | 'requirements'

export interface PublishDialogProps {
  client: Client
  orgId: string
  projectId: string
  file: Pick<KnowledgeFile, 'id' | 'name' | 'kind' | 'documentId' | 'currentVersion' | 'attachedFiles'>
  /** There are pages below it, which stay. */
  hasBelow: boolean
  /** The folders of the project's files. */
  folders: readonly KnowledgeFolder[]
  /** The window stays until it is known where to go from here. */
  onPublished(published: PrivatePublished): Promise<void>
  /** It cannot be published as it was: something of it is different by now. */
  onChanged(): void
  onClose(): void
}

export function PublishDialog({ client, orgId, projectId, file, hasBelow, folders, onPublished, onChanged, onClose }: PublishDialogProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const isPage = file.documentId !== null
  const [where, setWhere] = useState<Where>('knowledge')
  const [folderId, setFolderId] = useState<string | null>(null)
  const [parentId, setParentId] = useState<string | null>(null)
  const { stem, ending } = nameParts(file)
  /** Another name, once this one was taken there. */
  const [name, setName] = useState<string | null>(null)
  const [found, setFound] = useState<{ words: string; mayKeep: boolean } | null>(null)
  const [reason, setReason] = useState('')
  const isRequirement = where === 'requirements'
  const { pages, again } = useRequirementPages(client, orgId, projectId, isRequirement)
  const { busy, problem, run, clear } = useSending((error): SpecsProblem => {
    const counts = foundOf(error)
    if (counts.length > 0) setFound({ words: foundWords(t, counts as PersonalDataCount[], i18n.language || 'en'), mayKeep: codeOf(error) === 'personal_data_found' })
    if (codeOf(error) !== 'name_taken') return privateProblem(error)
    setName((now) => now ?? stem)
    return { key: 'specs.knowledge.errors.nameTaken', field: 'name' }
  })
  const asked = name === null ? undefined : nameOf(name, ending)
  const isReasonShort = found !== null && reason.trim().length < PERSONAL_DATA_REASON_MIN_CHARS
  const folderPlaces = useMemo(() => foldersOfProject(t, folders, file.id), [t, folders, file.id])
  const pagePlaces = useMemo(() => pagesFor(t, pages.nodes ?? []), [t, pages.nodes])
  const top = (words: string) => ({ name: t(words), note: null })
  const pick = <T,>(set: (to: T) => void) => (to: T) => {
    set(to)
    // what was said of the place before does not hold here
    if (problem) clear()
  }
  const whatGoes = [
    ...(isPage ? [t('specs.knowledge.private.publish.page')] : file.currentVersion > 1 ? [t('specs.knowledge.private.publish.file')] : []),
    ...(hasBelow ? [t('specs.knowledge.private.publish.below')] : []),
    ...(file.attachedFiles > 0 ? [t('specs.knowledge.private.publish.attached', { count: file.attachedFiles })] : []),
  ]
  const isReady = !busy && asked !== null && !isReasonShort && (!isRequirement || pages.nodes !== null)

  return (
    <SettingsDialog
      name="knowledge-publish"
      title={t('specs.knowledge.private.publish.title', { name: file.name })}
      description={
        <>
          <p>{t('specs.knowledge.private.publish.help')}</p>
          {whatGoes.length > 0 && <p>{whatGoes.join(' ')}</p>}
        </>
      }
      busy={busy}
      wide
      scrollBody
      onClose={onClose}
      onSubmit={() => {
        if (!isReady) return
        void run(async () => {
          try {
            const more = { ...(asked ? { name: asked } : {}), ...(found ? { keepPersonalData: reason.trim() } : {}) }
            await onPublished(await client.call('specs.knowledge.private.publish', { params: { orgId, fileId: file.id }, body: { to: isRequirement ? { kind: 'requirements', parentId } : { kind: 'knowledge', folderId }, ...more } }))
          } catch (error) {
            if (['conflict', 'not_found'].includes(codeOf(error) ?? '')) onChanged()
            throw error
          }
        }, onClose)
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.knowledge.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={!isReady} data-private-publish="">{t(busy ? 'specs.knowledge.private.publish.busy' : 'specs.knowledge.private.publish.submit')}</PrimaryButton>
        </>
      }
    >
      {isPage && (
        <CardChoice
          label={{ text: t('specs.knowledge.private.publish.where') }}
          name="publish"
          value={where}
          busy={busy}
          options={[
            { value: 'knowledge', name: t('specs.project.tabs.knowledge'), hint: t('specs.knowledge.private.publish.asPage') },
            { value: 'requirements', name: t('specs.menu.place.requirements'), hint: t('specs.knowledge.private.publish.asRequirement') },
          ]}
          onPick={(value) => pick(setWhere)(value === 'requirements' ? 'requirements' : 'knowledge')}
        />
      )}
      {/* without a folder or a page there is nothing to choose */}
      {!isRequirement && folderPlaces.length > 0 && (
        <PlaceList
          places={folderPlaces}
          top={top('specs.knowledge.folders.top')}
          label={t('specs.knowledge.folders.chooseWhere')}
          searchLabel={t('specs.knowledge.pages.move.find')}
          value={folderId}
          busy={busy}
          onChange={pick(setFolderId)}
        />
      )}
      {isRequirement && pagePlaces.length > 0 && (
        <PlaceList
          key="pages"
          places={pagePlaces}
          top={top('specs.knowledge.private.publish.topPage')}
          label={t('specs.knowledge.private.publish.under')}
          searchLabel={t('specs.knowledge.private.publish.findPage')}
          value={parentId}
          busy={busy}
          onChange={pick(setParentId)}
        />
      )}
      {isRequirement && pages.nodes === null && pages.error === null && <SkeletonRows rows={4} label={t('specs.knowledge.private.publish.pagesLoading')} />}
      {isRequirement && pages.error !== null && <SpecsProblemNotice problem={privateProblem(pages.error)} onRetry={again} />}
      {name !== null && (
        <TextField
          id={`${id}-name`}
          label={t('specs.knowledge.private.publish.otherName')}
          value={name}
          maxLength={255}
          autoFocus
          autoComplete="off"
          error={asked === null ? t('specs.knowledge.rename.nameInvalid') : problem?.field === 'name' ? t(problem.key, problem.values) : null}
          {...(ending ? { hint: t('specs.knowledge.rename.ending', { ending }) } : {})}
          onChange={(event) => pick(setName)(event.target.value)}
          data-private-name=""
        />
      )}
      {found && (
        <div className="flex min-w-0 flex-col gap-2 rounded-md border border-info/50 p-3 text-label-sm" data-private-personal-data="">
          <p>{t('specs.personalData.note.found', { found: found.words })}</p>
          {found.mayKeep && (
            <TextField
              id={`${id}-reason`}
              label={t('specs.personalData.reason.label')}
              hint={t('specs.personalData.reason.hint')}
              value={reason}
              maxLength={PERSONAL_DATA_REASON_MAX_CHARS}
              onChange={(event) => pick(setReason)(event.target.value)}
              data-private-reason=""
            />
          )}
        </div>
      )}
      <SpecsProblemNotice problem={problem?.field === 'name' ? null : problem} />
    </SettingsDialog>
  )
}

/** The pages of the requirements, read when somebody wants one there. */
function useRequirementPages(client: Client, orgId: string, projectId: string, isOn: boolean): { pages: { nodes: readonly FeatureTreeNode[] | null; error: unknown }; again(): void } {
  const [pages, setPages] = useState<{ nodes: readonly FeatureTreeNode[] | null; error: unknown }>({ nodes: null, error: null })
  const [round, setRound] = useState(0)
  useEffect(() => {
    if (!isOn) return
    let isHere = true
    setPages((now) => ({ ...now, error: null }))
    client.call('specs.features.tree', { params: { orgId, projectId } }).then(
      ({ items }) => isHere && setPages({ nodes: items, error: null }),
      (error: unknown) => isHere && setPages({ nodes: null, error }),
    )
    return () => {
      isHere = false
    }
  }, [client, orgId, projectId, isOn, round])
  return { pages, again: () => setRound((now) => now + 1) }
}
