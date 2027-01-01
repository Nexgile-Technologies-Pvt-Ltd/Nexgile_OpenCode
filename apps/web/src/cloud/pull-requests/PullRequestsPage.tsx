/**
 * The pull requests of the connected repositories in Cowork, `/o/:orgSlug/agents/pull-requests` and `…/pull-requests/:repositoryId/:number` (PRQ-4,
 * docs/cloud/read-pull-requests.md): a list of the open ones, and a page that is made for reading one of them.
 */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { PROJECT_BACK } from '../../pages/page-headings'
import { FeatureDisabledPage } from '../../shell/FlagGate'
import { flagsStore } from '../../shell/flags'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import type { ShellPageProps } from '../../shell/routes'
import { ShellLink } from '../../shell/ShellLink'
import { CARD } from '../looks'
import { useAnswer } from '../use-answer'
import { listPath, placeOf, pullRequestPath, soughtOf } from './address'
import { OnePullRequest } from './OnePullRequest'
import { NotRead } from './parts'
import { pullRequestRefusal } from './problems'
import { PullRequestList } from './PullRequestList'
import type { PullRequestClient } from './use-pull-requests'

const PAGE = 'mx-auto flex w-full max-w-[110rem] min-w-0 flex-col gap-4 px-4 pt-4 pb-8 font-sans wrap-break-word text-foreground sm:px-8 sm:pt-5'

/** Somebody has the address of a pull request at its Git host, from a mail or a chat: its page opens in the place of this one. */
function Sought({ client, url, onOff }: { client: PullRequestClient; url: string; onOff(error: unknown): void }) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const { value, error, reading, again } = useAnswer(url, (signal) => client.call('pullRequests.find', { params: { orgId }, query: { url } }, { signal }))
  useEffect(() => { if (value) navigateShell(pullRequestPath(slug, value.repositoryId, value.number), { replace: true }) }, [value, slug])
  useEffect(() => { if (error !== null) onOff(error) }, [error, onOff])
  if (error === null) return <LoadingRows label={t('web.pullRequests.page.reading')} />
  const refusal = pullRequestRefusal(error)
  return (
    <>
      <ShellLink href={listPath(slug)} className={`${PROJECT_BACK} self-start`} data-all-pull-requests=""><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('web.pullRequests.title')}</ShellLink>
      {refusal.isGone || refusal.key === 'web.pullRequests.refused.address'
        ? <div className={`${CARD} flex flex-col items-start gap-2 p-5`} data-not-found=""><h1 className="text-label-lg font-semibold">{t('web.pullRequests.sought.title')}</h1><p className="text-label text-secondary">{t('web.pullRequests.sought.about')}</p></div>
        : <NotRead error={error} reading={reading} onRetry={again} />}
    </>
  )
}

function PullRequests({ client, rest }: { client: PullRequestClient; rest: string }) {
  const { orgId } = useCurrentOrg()
  const search = useShellSearch()
  const [isOff, setOff] = useState(false)
  const onOff = useCallback((error: unknown) => {
    if (!pullRequestRefusal(error).isOff) return
    setOff(true)
    void flagsStore.load(orgId)
  }, [orgId])
  if (isOff) return <FeatureDisabledPage flag="cloud.pull_request_page" />
  const { at, isWrong } = placeOf(rest)
  const url = at ? null : soughtOf(search)
  return (
    <div className={PAGE} data-pull-requests-area="">
      {at ? <OnePullRequest key={`${at.repositoryId}/${at.number}`} client={client} repositoryId={at.repositoryId} number={at.number} onOff={onOff} />
        : url ? <Sought key={url} client={client} url={url} onOff={onOff} />
          : <PullRequestList client={client} isWrongAddress={isWrong} onOff={onOff} />}
    </div>
  )
}

/** Another organisation starts anew: nothing of the one before shows. */
export default function PullRequestsPage({ params, client = platform }: ShellPageProps & { client?: PullRequestClient }) {
  return <PullRequests key={useCurrentOrg().orgId} client={client} rest={params['*'] ?? ''} />
}
