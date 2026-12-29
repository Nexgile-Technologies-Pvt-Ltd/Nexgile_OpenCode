/**
 * `/try-models?runtime=…&package=…&agent=…&area=…&models=…` (MDL-4, docs/agents/try-a-draft.md): the link of the Console of a Runtime to a new conversation with
 * these models. The Runtime knows the package and not the project, so this page asks which project it is and leads on. Somebody who may not see it reads
 * that they cannot open it, and nothing else: not whether it exists.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SecondaryButton } from '../../pages/page-parts'
import { codeOf } from '../../shell/errors'
import { LoadingScreen } from '../../shell/LoadingScreen'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import type { ShellPageProps } from '../../shell/routes'
import { useShellTitle } from '../../shell/titles'
import { Problem } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { studioProjectPath } from '../paths'
import { studioProblem } from '../studio-errors'
import { queryOfStart, startOf } from './place'

function CannotOpen({ onAgain }: { onAgain(): void }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  useShellTitle('studio.try.link.cannotOpen')
  return (
    <div className="mx-auto flex h-full max-w-lg flex-col justify-center gap-3 px-4" data-try-link="refused">
      <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('studio.try.link.cannotOpen')}</h1>
      <p className="text-secondary">{t('studio.try.link.why')}</p>
      <div className="flex flex-wrap items-center gap-4">
        <SecondaryButton onClick={onAgain}>{t('common.retry')}</SecondaryButton>
        <a href="/" className="text-label text-accent underline-offset-4 hover:underline">{t('web.shell.notFound.home')}</a>
      </div>
    </div>
  )
}

export function TryLinkPage({ client = platform }: Partial<ShellPageProps> & { client?: StudioClient }) {
  const { t } = useTranslation()
  const search = useShellSearch()
  const [start, name] = useMemo(() => [startOf(search), new URLSearchParams(search).get('package') ?? ''], [search])
  const [failed, setFailed] = useState<unknown>(null)
  const wanted = useRef('')
  const find = useCallback(() => {
    wanted.current = search
    setFailed(null)
    if (!start || name === '') return
    client.call('me.tryPlace.find', { query: { runtime: start.runtime, package: name } }).then(
      ({ orgSlug, projectId }) => { if (wanted.current === search) navigateShell(studioProjectPath(orgSlug, projectId, 'try', queryOfStart(start)), { replace: true }) },
      (error: unknown) => { if (wanted.current === search) setFailed(error) },
    )
  }, [client, start, name, search])
  useEffect(() => {
    find()
    return () => { wanted.current = '' }
  }, [find])
  if (!start || name === '' || ['not_found', 'invalid_request'].includes(codeOf(failed) ?? '')) return <CannotOpen onAgain={find} />
  // its session is over: the shell asks for a sign-in and comes back here
  if (failed === null || studioProblem(failed).silent) return <LoadingScreen label={t('studio.try.link.finding')} />
  return <div className="mx-auto flex h-full max-w-md flex-col justify-center px-4"><Problem error={failed} onRetry={find} /></div>
}
