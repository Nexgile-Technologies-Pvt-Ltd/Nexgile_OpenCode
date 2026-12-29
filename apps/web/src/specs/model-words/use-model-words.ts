/** What the words for a model mean in a project (CWK-7), read once for a page or a dialog. */
import { useEffect, useState } from 'react'
import type { ProjectModelWords } from '@nexgile/platform-client'
import { useFlag } from '../../shell/flags'
import type { SpecsClient } from '../hooks/useSpecsProject'

/** Null until it is read, while the words are switched off, and when it cannot be: then no choice is shown, and everything runs as Recommended. */
export function useModelWords(client: SpecsClient, orgId: string, projectId: string | null): ProjectModelWords | null {
  const isOn = useFlag('specs.model_words', orgId)
  const [words, setWords] = useState<ProjectModelWords | null>(null)
  useEffect(() => {
    let isThere = true
    setWords(null)
    if (!isOn || projectId === null) return
    client.call('specs.modelWords.get', { params: { orgId, projectId } }).then(
      (read) => { if (isThere) setWords(read) },
      () => {},
    )
    return () => { isThere = false }
  }, [client, isOn, orgId, projectId])
  return words
}
