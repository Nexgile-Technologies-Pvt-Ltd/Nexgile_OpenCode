/** What fits at a place of a file (STU-6), found out beside the page. The worker starts with the first question. */
import { useEffect, useMemo, useRef } from 'react'
import type { KnownSystems } from '@nexgile/agent-spec/apps'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import type { GroupsOn } from '@nexgile/agent-spec/new-parts'
import type { HintsSource } from './editor-hints'
import { startHints } from './workers'

export function useHints(files: PackageFiles, path: string, on: GroupsOn, systems?: KnownSystems): HintsSource {
  const now = useRef({ files, path, on, systems })
  now.current = { files, path, on, systems }
  const worker = useRef<ReturnType<typeof startHints> | null>(null)
  useEffect(() => () => {
    worker.current?.close()
    worker.current = null
  }, [])
  return useMemo(() => {
    // Without a hint the person writes on by hand
    const ask = async (about: 'write' | 'word', text: string, offset: number, givesWay = false) => {
      worker.current ??= startHints()
      const { files, path, on, systems } = now.current
      return await worker.current.run(files, { about, path, text, offset, systems, on }, givesWay).then((answer) => answer ?? undefined, () => null)
    }
    return {
      hintsAt: async (text, offset) => {
        const answer = await ask('write', text, offset)
        return answer && ('hints' in answer ? answer.hints : null)
      },
      aboutAt: async (text, offset, isAsked) => {
        const answer = await ask('word', text, offset, !isAsked)
        return answer && ('word' in answer ? answer.word : null)
      },
    }
  }, [])
}
