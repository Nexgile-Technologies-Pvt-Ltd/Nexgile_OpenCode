/** Saves the version that the page shows as one file (FLW-8). With a key or a password in the project there is no file, and the places stand here. */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_FILE_KINDS, type PlatformClient, type StudioFileKind, type StudioFileSecrets, type StudioProject } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { detailsOf, reasonOf } from '../../shell/errors'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ShellLink } from '../../shell/ShellLink'
import { SaidHere } from '../changes/parts'
import { studioProjectPath } from '../paths'
import { useStep } from '../release/parts'
import { saveAs } from '../save-as'
import { fileNameOf } from '../../specs/file-name'
import { studioProblem } from '../studio-errors'

/** The places with something that nobody else should get. Null: something else went wrong. */
const secretsOf = (error: unknown): StudioFileSecrets | null => (reasonOf(error) === 'secret' ? (detailsOf(error) as unknown as StudioFileSecrets) : null)

export function SaveAsFileDialog({ project, version, onClose, client = platform }: { project: StudioProject; version: number; onClose(): void; client?: Pick<PlatformClient, 'download'> }) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const id = useId()
  const [as, setAs] = useState<StudioFileKind>('zip')
  const [name, setName] = useState<string | null>(null)
  const { busy, error, run } = useStep(undefined, (_, caught) => studioProblem(caught))
  const close = useRef<HTMLButtonElement>(null)
  const save = () => void run('save', async ({ focus }) => {
    setName(null)
    const res = await client.download('studio.versions.download', { params: { orgId, projectId: project.id, version }, query: { as } })
    const called = fileNameOf(res.headers.get('content-disposition'), `v${version}.${as}`)
    saveAs(await res.blob(), called)
    setName(called)
    focus(close.current)
  })
  const secrets = secretsOf(error)
  const problem = error === null || secrets ? null : studioProblem(error)
  return (
    <SettingsDialog
      name="studio-save-as-file" title={t('studio.asFile.save.title')} description={<p>{t('studio.asFile.save.about', { version })}</p>} wide busy={busy !== null} onClose={onClose} onSubmit={save}
      actions={
        <>
          <SecondaryButton ref={close} onClick={onClose} disabled={busy !== null}>{t(name === null ? 'common.cancel' : 'common.close')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy !== null}>{t(busy ? 'studio.asFile.save.busy' : 'studio.asFile.save.button')}</PrimaryButton>
        </>
      }
    >
      <fieldset className="flex min-w-0 flex-col gap-2" disabled={busy !== null}>
        <legend className="mb-1 text-label-sm font-medium">{t('studio.asFile.save.kind')}</legend>
        {STUDIO_FILE_KINDS.map((kind) => (
          <label key={kind} className="flex min-h-9 min-w-0 cursor-pointer items-center gap-2.5 rounded-lg border border-border px-3 text-label-sm hover:bg-fill-hover has-checked:border-accent has-checked:bg-fill-selected has-focus-visible:ring-2 has-focus-visible:ring-accent">
            <input type="radio" name={`${id}-kind`} value={kind} checked={as === kind} onChange={() => { setAs(kind); setName(null) }} className="size-4 shrink-0 accent-[var(--accent-solid)] outline-none" />
            <span className="min-w-0 wrap-anywhere">{t(`studio.asFile.as.${kind}`)}</span>
          </label>
        ))}
      </fieldset>
      <SaidHere isResult>{name !== null && <p dir="auto" className="text-label-sm font-medium wrap-anywhere" data-saved-as={name}>{t('studio.asFile.save.done', { name })}</p>}</SaidHere>
      {secrets && (
        <Notice>
          <p>{t('studio.asFile.save.secret', { count: secrets.total, number: formatNumber(secrets.total) })}</p>
          <ul role="list" className="mt-2 flex min-w-0 flex-col gap-1.5" data-file-secrets={secrets.total}>
            {secrets.files.map(({ path, line }) => (
              <li key={path} className="min-w-0"><ShellLink href={studioProjectPath(slug, project.id, 'code', { file: path, line: String(line) })} className="font-mono text-label-sm underline underline-offset-2 wrap-anywhere">{t('studio.canvas.place', { file: path, line })}</ShellLink></li>
            ))}
          </ul>
          {secrets.total > secrets.files.length && <p className="mt-2">{t('studio.asFile.save.secretMore', { shown: formatNumber(secrets.files.length), all: formatNumber(secrets.total) })}</p>}
        </Notice>
      )}
      {problem && !problem.silent && <RequestError problem={problem} />}
    </SettingsDialog>
  )
}
