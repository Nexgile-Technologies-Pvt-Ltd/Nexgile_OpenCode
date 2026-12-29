/** DOC-7: **Set up folders** with what it reads: the features with the specs that change them, and the connected repositories. */
import { useEffect, useState } from 'react'
import type { PlatformClient } from '@nexgile/platform-client'
import { SetUpFoldersDialog, type SetUpFoldersDialogProps } from './SetUpFoldersDialog'
import { allRepositories } from '../every-page'

export function SetUpFolders({ client, orgId, projectId, ...dialog }: Omit<SetUpFoldersDialogProps, 'features' | 'repositories'> & { client: Pick<PlatformClient, 'call'>; orgId: string; projectId: string }) {
  const [features, setFeatures] = useState<SetUpFoldersDialogProps['features']>(null)
  const [repositories, setRepositories] = useState<SetUpFoldersDialogProps['repositories']>(null)
  useEffect(() => {
    let isHere = true
    const params = { orgId, projectId }
    // what cannot be read offers no structure of its own; the others do not wait for it
    client.call('specs.features.tree', { params }).then((tree) => isHere && setFeatures(tree.items), () => undefined)
    allRepositories(client, params).then((items) => isHere && setRepositories(items), () => undefined)
    return () => {
      isHere = false
    }
  }, [client, orgId, projectId])
  return <SetUpFoldersDialog {...dialog} features={features} repositories={repositories} />
}
