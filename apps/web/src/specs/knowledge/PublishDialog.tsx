/** KNW-3: what somebody kept for themselves becomes something of everybody's: where it goes, and what has to be settled before. */
import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PERSONAL_DATA_REASON_MAX_CHARS, PERSONAL_DATA_REASON_MIN_CHARS, type FeatureTree, type KnowledgeFile, type KnowledgeFolder, type PersonalDataCount, type PrivatePublishBody } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { codeOf } from '../../shell/errors'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { useSending } from '../contents/useSending'
import { foundOf, foundWords } from '../personal-data/model'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { nameOf, nameParts } from './name-model'
import { foldersFor } from './pages-model'
import { optionsNamed, PlaceChoice, TOP } from './PlaceChoice'
import { privateProblem, requirementOptions } from './private-model'

type Kind = PrivatePublishBody['to']['kind']
/** What stands at the field for the reason. */
const ABOUT_REASON: ReadonlySet<string> = new Set(['specs.personalData.errors.reason', 'specs.personalData.errors.inReason'])

export interface PublishDialogProps {
  file: Pick<KnowledgeFile, 'id' | 'name' | 'kind'>
  /** Something is below the page, which stays where it is. */
  hasBelow: boolean
  /** Those of everybody. */
  folders: readonly KnowledgeFolder[]
  /** The requirements that it can go under; null: it cannot go there, because it is a file or the person may not write there. */
  findRequirements: (() => Promise<Pick<FeatureTree, 'items'>>) | null
  publish(body: PrivatePublishBody): Promise<void>
  onClose(): void
}

/** The requirements, asked for when somebody wants to put it there. */
function useRequirements(find: PublishDialogProps['findRequirements'], isWanted: boolean) {
  const { t } = useTranslation()
  const [found, setFound] = useState<{ items: FeatureTree['items'] } | { problem: SpecsProblem } | null>(null)
  const read = useCallback(async () => {
    if (!find) return
    setFound(null)
    setFound(await find().catch((error: unknown) => ({ problem: specsProblem(error) })))
  }, [find])
  useEffect(() => {
    if (isWanted) void read()
  }, [isWanted, read])
  const options = useMemo(() => (found && 'items' in found ? requirementOptions(found, t('specs.knowledge.tree.isTooDeep')) : null), [found, t])
  return { options, problem: found && 'problem' in found ? found.problem : null, again: () => void read() }
}

export function PublishDialog({ file, hasBelow, folders, findRequirements, publish, onClose }: PublishDialogProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const [kind, setKind] = useState<Kind>('knowledge')
  const [to, setTo] = useState<string | undefined>(TOP)
  const [typed, setTyped] = useState('')
  const { stem, ending } = nameParts(file)
  /** Null: its own; a text once that one is taken there. */
  const [name, setName] = useState<string | null>(null)
  const [personal, setPersonal] = useState<{ found: PersonalDataCount[]; reason: string | null } | null>(null)
  const { busy, problem, run } = useSending(privateProblem)
  const requirements = useRequirements(findRequirements, kind === 'requirements')
  const words = typed.trim()
  // a page without its folders: nothing is refused for a file that goes in alone
  const places = useMemo(() => foldersFor(folders, { fileId: file.id, folderId: null }).map(({ under, refused: _, ...spot }) => ({ ...spot, value: 'folderId' in under ? under.folderId : under.fileId, note: null })), [folders, file.id])
  const all = kind === 'knowledge' ? places : (requirements.options ?? [])
  const choose = (next: Kind) => {
    setKind(next)
    setTo(TOP)
    setTyped('')
  }
  const send = async (): Promise<SpecsProblem | void> => {
    const at = to === TOP || to === undefined ? null : to
    const given = name === null ? null : nameOf(name, ending)
    if (name !== null && given === null) return { key: 'specs.knowledge.rename.nameInvalid', field: 'name' }
    const reason = personal?.reason?.trim() ?? null
    if (reason !== null && reason.length < PERSONAL_DATA_REASON_MIN_CHARS) return { key: 'specs.personalData.errors.reason' }
    try {
      await publish({ to: kind === 'knowledge' ? { kind, folderId: at } : { kind, parentId: at }, ...(given === null ? {} : { name: given }), ...(reason === null ? {} : { keepPersonalData: reason }) })
    } catch (error) {
      if (codeOf(error) === 'name_taken') {
        setName((now) => now ?? stem)
        return { ...privateProblem(error), field: 'name' }
      }
      const found = foundOf(error)
      if (codeOf(error) === 'personal_data_found' && found.length > 0) setPersonal((now) => ({ found, reason: now?.reason ?? null }))
      throw error
    }
  }
  const isOfName = problem?.field === 'name' && name !== null
  const isOfReason = personal !== null && personal.reason !== null && problem !== null && ABOUT_REASON.has(problem.key)
  return (
    <SettingsDialog
      name="knowledge-publish"
      title={t('specs.knowledge.mine.publish.title', { name: file.name })}
      busy={busy}
      wide
      scrollBody
      onClose={onClose}
      onSubmit={() => {
        if (to !== undefined) void run(send, onClose)
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.knowledge.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || to === undefined} data-knowledge-publish-save="">{t(busy ? 'specs.knowledge.mine.publish.busy' : 'specs.knowledge.mine.publish.yes')}</PrimaryButton>
        </>
      }
    >
      <p className="text-label-sm" data-knowledge-publish-text="">{t('specs.knowledge.mine.publish.text')}{hasBelow && ` ${t('specs.knowledge.mine.publish.below')}`}</p>
      {findRequirements && (
        <fieldset className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-label-sm" disabled={busy}>
          <legend className="sr-only">{t('specs.knowledge.folders.chooseWhere')}</legend>
          {(['knowledge', 'requirements'] as const).map((one) => (
            <label key={one} className="inline-flex min-h-8 items-center gap-2 pointer-coarse:min-h-11">
              <input type="radio" name={`${id}-kind`} checked={kind === one} onChange={() => choose(one)} data-knowledge-publish-to={one} />
              {t(one === 'knowledge' ? 'specs.project.tabs.knowledge' : 'specs.project.tabs.requirements')}
            </label>
          ))}
        </fieldset>
      )}
      {requirements.problem && kind === 'requirements' ? <SpecsProblemNotice problem={requirements.problem} onRetry={requirements.again} />
        : kind === 'requirements' && !requirements.options ? <SkeletonRows rows={3} label={t('specs.knowledge.loading')} />
        : <PlaceChoice key={kind} typed={typed} onTyped={setTyped} options={words === '' ? all : optionsNamed(all, words)} topNote={null} chosen={to} onChoose={setTo} busy={busy} findLabel={t(kind === 'knowledge' ? 'specs.knowledge.mine.publish.findFolder' : 'specs.knowledge.mine.publish.findRequirement')} />}
      {name !== null && (
        <TextField
          id={`${id}-name`}
          label={t('specs.knowledge.mine.publish.name')}
          {...(ending ? { hint: t('specs.knowledge.rename.ending', { ending }) } : {})}
          value={name}
          maxLength={255}
          autoComplete="off"
          error={isOfName ? t(problem.key, problem.values) : null}
          onChange={(event) => setName(event.target.value)}
          data-knowledge-publish-name=""
        />
      )}
      {personal && (
        <div className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3 text-label-sm" data-knowledge-publish-personal="">
          <p className="font-medium">{t('specs.personalData.note.found', { found: foundWords(t, personal.found, i18n.language || 'en') })}</p>
          <label className="inline-flex min-h-6 items-center gap-2">
            <input type="checkbox" checked={personal.reason !== null} onChange={(event) => setPersonal({ ...personal, reason: event.target.checked ? '' : null })} data-knowledge-publish-keep="" />
            {t('specs.personalData.note.keep')}
          </label>
          {personal.reason !== null && (
            <TextField
              id={`${id}-reason`}
              label={t('specs.personalData.reason.label')}
              hint={t('specs.personalData.reason.hint')}
              value={personal.reason}
              maxLength={PERSONAL_DATA_REASON_MAX_CHARS}
              error={isOfReason ? t(problem.key, problem.values) : null}
              onChange={(event) => setPersonal({ ...personal, reason: event.target.value })}
              data-knowledge-publish-reason=""
            />
          )}
        </div>
      )}
      <SpecsProblemNotice problem={isOfName || isOfReason ? null : problem} />
    </SettingsDialog>
  )
}
