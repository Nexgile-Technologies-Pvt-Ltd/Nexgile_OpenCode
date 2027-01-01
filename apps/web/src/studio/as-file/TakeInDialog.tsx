/** Takes a file into a project that is there, as a new version of it (FLW-8). The comparison stands before the button, and nothing is saved before. */
import { startOf } from '@nexgile/agent-spec/cut'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import type { StudioProject } from '@nexgile/platform-client'
import { RequestError } from '../../notifications/RequestError'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { reasonOf } from '../../shell/errors'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useKnownSession } from '../../shell/session'
import { navigateShell } from '../../shell/router'
import { comparisonPath } from '../changes/comparison'
import type { StudioClient } from '../home-store'
import { useOnce } from '../once'
import { studioProjectPath } from '../paths'
import { useStep } from '../release/parts'
import { studioProblem } from '../studio-errors'
import { keepTables } from './keep-tables'
import { saveOf, saysTheSame } from './taking'
import { TakeInFile } from './TakeInFile'
import { useTakeIn } from './use-take-in'

export interface TakeInProps {
  client: StudioClient
  project: StudioProject
  /** The newest version that the page knows, and its files. */
  version: number
  files: PackageFiles
  /** The project has a newer version than the page shows. */
  onChanged(): Promise<void>
  onClose(): void
}

export function TakeInDialog({ client, project, version: newest, files: newestFiles, onChanged, onClose }: TakeInProps) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const userId = useKnownSession().session?.user.id ?? ''
  // The page behind it takes a version of somebody else every few seconds. The comparison stays the one that the person reads, and the service says when it is not right any more: else
  // one press would write over what came a moment ago, and nobody would be told
  const [{ version, files, isOver }, setShown] = useState({ version: newest, files: newestFiles, isOver: false })
  if (isOver && newest !== version) setShown({ version: newest, files: newestFiles, isOver: false })
  const taking = useTakeIn(files)
  const { found, after, judged } = taking
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, (_, caught) => studioProblem(caught))
  const [done, setDone] = useState<{ from: number; version: number; joined: boolean } | null>(null)
  const [isNotKept, setNotKept] = useState(false)
  const said = useRef<HTMLParagraphElement>(null)
  useEffect(() => { if (done) said.current?.focus() }, [done])
  const tables = useMemo(() => (found.is === 'tables' && found.found.ok ? found.found.tables : []), [found])
  const isNewer = reasonOf(error) === 'same_place_changed'
  const canSave = after !== null && judged !== null && !saysTheSame(judged)

  const save = useCallback(() => {
    if (tables.length > 0 && found.is === 'tables') {
      return void run('tables', async ({ isThere }) => {
        try {
          await keepTables({ userId, orgId, projectId: project.id }, tables, { name: found.name, files, version })
          setNotKept(false)
        } catch {
          return setNotKept(true)
        }
        if (!isThere()) return
        onClose()
        navigateShell(studioProjectPath(slug, project.id, 'tables'))
      })
    }
    if (!after || !judged || found.is === 'nothing') return
    void run('save', async () => {
      const body = saveOf(version, after, judged, startOf(t('studio.asFile.take.message', { name: found.name }), 500))
      try {
        const { version: next, joined } = await once(body, (idempotencyKey) => client.call('studio.versions.save', { params: { orgId, projectId: project.id }, body }, { idempotencyKey }))
        setDone({ from: version, version: next.version, joined: joined !== null })
      } catch (caught) {
        // Shows what the file would do to the project as it is now, beside why nothing was saved
        if (reasonOf(caught) === 'same_place_changed') {
          await onChanged()
          setShown((shown) => ({ ...shown, isOver: true }))
        }
        throw caught
      }
      await onChanged()
    })
  }, [after, judged, found, tables, version, files, run, once, client, userId, orgId, project.id, slug, t, onChanged, onClose])

  const problem = useMemo(() => (error === null || isNewer ? null : studioProblem(error)), [error, isNewer])
  if (done) {
    return (
      <SettingsDialog
        name="studio-take-in" title={t('studio.asFile.take.title')} wide="lg" onClose={onClose}
        actions={<><SecondaryButton onClick={onClose}>{t('common.close')}</SecondaryButton><PrimaryButton onClick={() => { onClose(); navigateShell(comparisonPath(slug, project.id, { from: done.from, to: done.version })) }} data-taken-look="">{t('studio.asFile.take.look')}</PrimaryButton></>}
      >
        <p ref={said} tabIndex={-1} className="text-label outline-none" data-taken-version={done.version}>{t('studio.asFile.take.done', { version: done.version })}{done.joined && ` ${t('studio.asFile.take.joined')}`}</p>
      </SettingsDialog>
    )
  }
  return (
    <SettingsDialog
      name="studio-take-in" title={t('studio.asFile.take.title')} wide="lg" scrollBody busy={busy !== null} onClose={onClose} onSubmit={save}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy !== null || (tables.length === 0 && !canSave)}>{t(tables.length > 0 ? 'studio.asFile.take.tables' : busy ? 'studio.asFile.take.busy' : 'studio.asFile.take.save')}</PrimaryButton>
        </>
      }
    >
      {isNewer && <Notice><p data-take-in-newer="">{t('studio.asFile.take.newer')}</p></Notice>}
      <TakeInFile of={taking} disabled={busy !== null} />
      {isNotKept && <p role="alert" className="text-label-sm text-destructive" data-not-kept="">{t('studio.asFile.failed.notKept')}</p>}
      {problem && !problem.silent && <RequestError problem={problem} />}
    </SettingsDialog>
  )
}
