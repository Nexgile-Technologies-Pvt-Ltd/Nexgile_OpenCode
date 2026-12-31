/**
 * The wikis of repositories in Cowork, `/o/:orgSlug/agents/wiki`, `…/wiki/:repositoryId` and `…/wiki/:repositoryId/:page#heading` (WIS-3,
 * docs/cloud/repository-wiki.md): what the code is and how it works, with the lines behind each sentence, kept up to date by the agent.
 */
import { useCallback, useState } from 'react'
import { FeatureDisabledPage } from '../../shell/FlagGate'
import { flagsStore } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import type { ShellPageProps } from '../../shell/routes'
import { placeOf } from './address'
import { OneWiki } from './OneWiki'
import { wikiRefusal } from './problems'
import type { WikiClient } from './use-wiki'
import { WikiList } from './WikiList'

const PAGE = 'mx-auto flex w-full max-w-[100rem] min-w-0 flex-col gap-4 px-4 pt-4 pb-8 font-sans wrap-break-word text-foreground sm:px-8 sm:pt-5'

function Wikis({ client, rest }: { client: WikiClient; rest: string }) {
  const { orgId } = useCurrentOrg()
  const [isOff, setOff] = useState(false)
  const onOff = useCallback((error: unknown) => {
    if (!wikiRefusal(error).isOff) return
    setOff(true)
    void flagsStore.load(orgId)
  }, [orgId])
  if (isOff) return <FeatureDisabledPage flag="cloud.repository_wiki" />
  const { repositoryId, page, isWrong } = placeOf(rest)
  return (
    <div className={PAGE} data-wiki-area="">
      {repositoryId ? <OneWiki key={repositoryId} client={client} repositoryId={repositoryId} page={page} isWrongAddress={isWrong} onOff={onOff} /> : <WikiList client={client} isWrongAddress={isWrong} onOff={onOff} />}
    </div>
  )
}

/** Another organisation starts anew: nothing of the one before shows. */
export default function WikiPage({ params, client = platform }: ShellPageProps & { client?: WikiClient }) {
  return <Wikis key={useCurrentOrg().orgId} client={client} rest={params['*'] ?? ''} />
}
