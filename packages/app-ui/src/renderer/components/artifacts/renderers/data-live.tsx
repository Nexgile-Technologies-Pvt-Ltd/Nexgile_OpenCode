/**
 * The `data` renderer the app registers (ART-34, #267): the dashboard of `@nexgile/ui`, with the
 * artifact's data store laid over its series. `write_artifact_data` writes the store without a new
 * version and pushes `artifacts:changed` with change `data`; the open dashboard reads the store
 * again then, so an appended point shows in the open chart at once.
 */

import * as React from 'react'
import { registerArtifactRenderer, type ArtifactRendererProps } from '@nexgile/ui/artifacts/registry'
import { DataArtifactRenderer } from '@nexgile/ui/charts'
import type { DataStoreSeries } from '@nexgile/shared/artifacts/data'
import { useReconnectCount } from '@/hooks/useReconnectCount'

/** The artifact's data store, read now and again on each `data` change. */
export function useArtifactDataStore(workspaceId: string, id: string): DataStoreSeries | null {
  const [store, setStore] = React.useState<DataStoreSeries | null>(null)
  const reconnects = useReconnectCount()
  React.useEffect(() => {
    if (!workspaceId) return
    let alive = true
    let reading = 0
    const read = () => {
      const ticket = ++reading
      window.electronAPI
        .getArtifactData(workspaceId, id)
        .then(snapshot => {
          // Only the latest read lands, so two quick writes never show out of order
          if (alive && ticket === reading) setStore(snapshot?.series ? { series: snapshot.series } : null)
        })
        .catch(() => {})
    }
    read()
    const off = window.electronAPI.onArtifactsChanged((changedWorkspace, event) => {
      if (changedWorkspace === workspaceId && event.id === id && event.change === 'data') read()
    })
    return () => {
      alive = false
      off()
    }
  }, [workspaceId, id, reconnects])
  return store
}

export function DataLiveRenderer({ workspaceId, artifact, content, theme }: ArtifactRendererProps) {
  const store = useArtifactDataStore(workspaceId, artifact.id)
  return <DataArtifactRenderer content={content} title={artifact.name} scheme={theme} store={store} />
}

/** Replaces the package's `data` registration with the one that follows the data store. */
export function registerLiveDataRenderer(): () => void {
  return registerArtifactRenderer('data', DataLiveRenderer, { label: 'Data' })
}
