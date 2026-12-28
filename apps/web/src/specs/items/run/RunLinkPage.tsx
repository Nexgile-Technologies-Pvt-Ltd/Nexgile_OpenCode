/**
 * `/run/:runId` (CWK-5): the link in a pull request, which names nothing but the run, because everybody can read the pull request of a public
 * repository. It asks for a sign-in (its route does) and leads on to the page of the run, with the round and the second that the link
 * names. Somebody who may not see the run reads that they cannot open it, and nothing else: not whether it exists.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CloudRunPlace } from '@nexgile/platform-client'
import { LoadingScreen } from '../../../shell/LoadingScreen'
import { usePageHeadingFocus } from '../../../shell/page-heading'
import { platform } from '../../../shell/platform'
import { navigateShell } from '../../../shell/router'
import type { ShellPageProps } from '../../../shell/routes'
import { useShellTitle } from '../../../shell/titles'
import { SpecsProblemNotice } from '../../components/parts'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { cloudRunPath, projectPath } from '../../paths'
import { specsProblem, type SpecsProblem } from '../../specs-errors'
import { filmPlaceOf, withFilmPlace } from './film-model'

/** Where the run is, with the place in its film that `search` names. A run of no work item has no page of its own. */
export function runLinkTarget({ orgSlug, projectKey, itemKey, runId }: CloudRunPlace, search: string): string {
  return itemKey === null ? projectPath(orgSlug, projectKey) : `${cloudRunPath(orgSlug, projectKey, itemKey, runId)}${withFilmPlace('', filmPlaceOf(search))}`
}

export function CannotOpen() {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  useShellTitle('specs.cloudRun.link.cannotOpen')
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-4 text-center" data-run-link-refused="">
      <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('specs.cloudRun.link.cannotOpen')}</h1>
      <a href="/" className="text-label text-accent underline-offset-4 hover:underline">{t('web.shell.notFound.home')}</a>
    </div>
  )
}

export default function RunLinkPage({ params, client = platform }: ShellPageProps & { client?: SpecsClient }) {
  const { t } = useTranslation()
  const runId = params.runId ?? ''
  const [state, setState] = useState<'finding' | 'refused' | SpecsProblem>('finding')
  const wanted = useRef('')
  const find = useCallback(() => {
    wanted.current = runId
    setState('finding')
    client.call('specs.cloudRuns.find', { params: { runId } }).then(
      (place) => { if (wanted.current === runId) navigateShell(runLinkTarget(place, window.location.search), { replace: true }) },
      (error) => {
        if (wanted.current !== runId) return
        const found = specsProblem(error)
        // Its session is over: the shell asks for a sign-in and comes back here
        if (!found.silent) setState(found.retryable ? found : 'refused')
      },
    )
  }, [client, runId])
  useEffect(() => {
    find()
    return () => { wanted.current = '' }
  }, [find])
  if (state === 'refused') return <CannotOpen />
  if (state === 'finding') return <LoadingScreen label={t('specs.cloudRun.link.finding')} />
  return <div className="mx-auto flex h-full max-w-md flex-col justify-center px-4"><SpecsProblemNotice problem={state} onRetry={find} /></div>
}
