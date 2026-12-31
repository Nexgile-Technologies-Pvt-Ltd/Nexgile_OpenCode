/**
 * HLP-2: "Read it from existing code": which part of the code, and the agent writes down what it does. Without code it says who connects it.
 * WHL-6: with `wholeHref` it is for a part alone, and all of the code has its page there.
 */
import { useEffect, useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useCodeReads } from '../code/use-code-reads'
import { couldBeFolder, typedFolder } from '../components/code-areas-model'
import { ShellLink } from '../components/parts'
import { SPECS_FIELD, SPECS_LABEL, SPECS_LINK } from '../components/specs-styles'
import { allRepositories } from '../every-page'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { START_TITLE } from '../recovery/start-words'

export const REVERSE_ENGINEERING = 'builtin/reverse-engineering'

export function FromCode({ client, org, project, wholeHref, isLocked, onRead, onClose }: { client: SpecsClient; org: CurrentOrg; project: SpecProjectDetail; /** Where all of the code is written down; null: here too. */ wholeHref: string | null; isLocked: boolean; onRead(request: string, from: Element | null): Promise<unknown>; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { state, reads } = useCodeReads({ client, orgId: org.orgId, orgSlug: org.slug, projectId: project.id, projectKey: project.key })
  const repositories = state.code?.repositories ?? []
  const [chosen, setChosen] = useState<string | null>(null)
  const [folder, setFolder] = useState('')
  const [isWrong, setIsWrong] = useState(false)
  const [isBusy, setIsBusy] = useState(false)
  const [proposed, setProposed] = useState<readonly string[]>([])
  const repository = repositories.find((one) => one.repositoryId === chosen) ?? repositories[0]
  const repositoryId = repository?.repositoryId
  // the folders that the project's documents link to, and those that change most: a list to choose from, and nothing is missing without it
  useEffect(() => {
    if (!repositoryId) return
    let isHere = true
    const at = { orgId: org.orgId, projectId: project.id }
    void (async () => {
      const connected = (await allRepositories(client, at)).find((one) => one.gitRepositoryId === repositoryId)
      if (!connected) return
      const areas = await client.call('specs.codeAreas.get', { params: { ...at, repositoryId: connected.id } })
      if (isHere) setProposed([...new Set([...areas.areas, ...areas.proposed].map((one) => one.path))])
    })().catch(() => {})
    return () => {
      isHere = false
    }
  }, [client, org.orgId, project.id, repositoryId])

  async function read(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!repository || isBusy || isLocked) return
    const path = typedFolder(folder)
    if (path === '' ? wholeHref !== null : !couldBeFolder(path)) return setIsWrong(true)
    const from = document.activeElement
    setIsBusy(true)
    try {
      await onRead(path === '' ? t('specs.newChange.code.askWhole', { repository: repository.fullName }) : t('specs.newChange.code.askFolder', { folder: path, repository: repository.fullName }), from)
    } finally {
      setIsBusy(false)
    }
  }

  const close = <SecondaryButton onClick={onClose}>{t('specs.newChange.back')}</SecondaryButton>
  if (state.status === 'idle' || (state.status === 'loading' && !state.code)) return <p role="status" className="text-center text-label-sm text-secondary">{t('specs.newChange.code.loading')}</p>
  if (!repository) {
    return (
      <div className="flex min-w-0 flex-col items-center gap-3 text-center text-label" data-change-code="none">
        <p>
          {t(state.status === 'failed' ? 'specs.newChange.code.failed' : reads?.connectHref ? 'specs.newChange.code.none' : 'specs.newChange.code.noneAsk')}{' '}
          {state.status !== 'failed' && reads?.connectHref && <ShellLink href={reads.connectHref} className={SPECS_LINK}>{t('specs.newChange.code.connect')}</ShellLink>}
        </p>
        {close}
      </div>
    )
  }
  return (
    <form className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-raised p-4 text-start" onSubmit={(event) => void read(event)} data-change-code="">
      <p className="text-label text-secondary">{t(wholeHref ? 'specs.newChange.code.saysPart' : 'specs.newChange.code.says')}</p>
      {wholeHref && <p className="text-label text-secondary">{t('specs.newChange.code.whole')}{' '}<ShellLink href={wholeHref} className={SPECS_LINK} data-whole-product="">{t(START_TITLE)}</ShellLink></p>}
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        {repositories.length > 1 && (
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={`${id}-repository`} className={SPECS_LABEL}>{t('specs.newChange.code.repository')}</label>
            <select id={`${id}-repository`} value={repositoryId} className={SPECS_FIELD} onChange={(event) => { setChosen(event.target.value); setFolder(''); setProposed([]) }}>
              {repositories.map((one) => <option key={one.repositoryId} value={one.repositoryId}>{one.fullName}</option>)}
            </select>
          </div>
        )}
        <div className={`flex min-w-0 flex-col gap-1.5 ${repositories.length > 1 ? '' : 'sm:col-span-2'}`}>
          <label htmlFor={`${id}-folder`} className={SPECS_LABEL}>{t(wholeHref ? 'specs.newChange.code.folderOfPart' : 'specs.newChange.code.folder')}</label>
          <input
            id={`${id}-folder`} list={`${id}-folders`} value={folder} autoFocus autoComplete="off" spellCheck={false} dir="ltr" className={`${SPECS_FIELD} font-mono`}
            aria-invalid={isWrong || undefined} aria-describedby={`${id}-hint`}
            onChange={(event) => { setFolder(event.target.value); setIsWrong(false) }}
          />
          <datalist id={`${id}-folders`}>{proposed.map((path) => <option key={path} value={path} />)}</datalist>
          <p id={`${id}-hint`} role={isWrong ? 'alert' : undefined} className={`text-label-sm ${isWrong ? 'text-destructive' : 'text-secondary'}`}>{t(isWrong ? (wholeHref && typedFolder(folder) === '' ? 'specs.newChange.code.folderMissing' : 'specs.newChange.code.folderWrong') : 'specs.newChange.code.folderHint')}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={isLocked || isBusy} aria-busy={isBusy || undefined}>{t('specs.newChange.code.read')}</PrimaryButton>
        {close}
      </div>
    </form>
  )
}
