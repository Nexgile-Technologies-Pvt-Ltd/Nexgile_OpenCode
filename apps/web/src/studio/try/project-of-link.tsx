/**
 * A link of the Console of a Runtime into a project of Studio. The Runtime knows the package and not the project, so the page asks which project it is and leads
 * on. Somebody who may not see it reads that they cannot open it, and nothing else: not whether it exists.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { STUDIO_PLACES_FOR } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { codeOf } from '../../shell/errors'
import { LoadingScreen } from '../../shell/LoadingScreen'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { navigateShell, useShellSearch } from '../../shell/router'
import { useShellTitle } from '../../shell/titles'
import { Problem } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { studioProblem } from '../studio-errors'

type What = (typeof STUDIO_PLACES_FOR)[number]
const WORDS = {
  try: { cannotOpen: 'studio.try.link.cannotOpen', why: 'studio.try.link.why', finding: 'studio.try.link.finding' },
  improve: { cannotOpen: 'studio.improve.link.cannotOpen', why: 'studio.improve.link.why', finding: 'studio.improve.link.finding' },
} as const satisfies Record<What, object>

function CannotOpen({ what, onAgain }: { what: What; onAgain(): void }) {
  const { t } = useTranslation()
  const words = WORDS[what]
  const heading = usePageHeadingFocus()
  useShellTitle(words.cannotOpen)
  return (
    <div className="mx-auto flex h-full max-w-lg flex-col justify-center gap-3 px-4" data-try-link="refused">
      <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t(words.cannotOpen)}</h1>
      <p className="text-secondary">{t(words.why)}</p>
      <div className="flex flex-wrap items-center gap-4">
        <SecondaryButton onClick={onAgain}>{t('common.retry')}</SecondaryButton>
        <a href="/" className="inline-flex items-center text-label text-accent underline-offset-4 hover:underline pointer-coarse:min-h-11">{t('web.shell.notFound.home')}</a>
      </div>
    </div>
  )
}

interface ProjectOfLinkProps {
  client: StudioClient
  /** Null: the link is not whole. It is the same object as long as the address is the same. */
  of: { runtime: string; package: string } | null
  what: What
  /** Where the link leads, once the project is known. */
  pathOf(orgSlug: string, projectId: string): string
}

export function ProjectOfLink({ client, of, what, pathOf }: ProjectOfLinkProps) {
  const { t } = useTranslation()
  const search = useShellSearch()
  const [failed, setFailed] = useState<unknown>(null)
  const wanted = useRef('')
  const lead = useRef(pathOf)
  lead.current = pathOf
  const find = useCallback(() => {
    wanted.current = search
    setFailed(null)
    if (!of) return
    client.call('me.tryPlace.find', { query: { ...of, ...(what !== 'try' && { for: what }) } }).then(
      ({ orgSlug, projectId }) => { if (wanted.current === search) navigateShell(lead.current(orgSlug, projectId), { replace: true }) },
      (error: unknown) => { if (wanted.current === search) setFailed(error) },
    )
  }, [client, of, what, search])
  useEffect(() => {
    find()
    return () => { wanted.current = '' }
  }, [find])
  if (!of || ['not_found', 'invalid_request'].includes(codeOf(failed) ?? '')) return <CannotOpen what={what} onAgain={find} />
  // its session is over: the shell asks for a sign-in and comes back here
  if (failed === null || studioProblem(failed).silent) return <LoadingScreen label={t(WORDS[what].finding)} />
  return <div className="mx-auto flex h-full max-w-md flex-col justify-center px-4"><Problem error={failed} onRetry={find} /></div>
}
