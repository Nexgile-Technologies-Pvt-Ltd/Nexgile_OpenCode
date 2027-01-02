/** DOC-7: **Set up folders** with what it reads: the features with the specs that change them, and the connected repositories. */
import { useMemo } from 'react'
import type { PlatformClient } from '@nexgile/platform-client'
import { SetUpFoldersDialog, type SetUpFoldersDialogProps } from './SetUpFoldersDialog'
import { NotRead, useChoices } from '../components/choices'
import { allRepositories } from '../every-page'

export function SetUpFolders({ client, orgId, projectId, ...dialog }: Omit<SetUpFoldersDialogProps, 'features' | 'repositories'> & { client: Pick<PlatformClient, 'call'>; orgId: string; projectId: string }) {
  // what cannot be read offers no structure of its own, which is said; the others do not wait for it
  const params = useMemo(() => ({ orgId, projectId }), [orgId, projectId])
  const features = useChoices('features', useMemo(() => async () => (await client.call('specs.features.tree', { params })).items, [client, params]))
  const repositories = useChoices('repositories', useMemo(() => () => allRepositories(client, params), [client, params]))
  return <SetUpFoldersDialog {...dialog} features={features.items} repositories={repositories.items} unread={<><NotRead choices={features} /><NotRead choices={repositories} /></>} />
}
