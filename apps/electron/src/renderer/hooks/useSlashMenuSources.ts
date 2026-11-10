import * as React from 'react'
import type { SlashInvocation } from '@nexgile/shared/plugins/types'
import type { SlashSteeringItem } from '@/components/ui/slash-command-menu'

export interface SlashMenuSources {
  /** Skills (`/skill-name`), plugin commands (`/plugin:command`) and command files (`/name`, MSH-10) */
  invocations: SlashInvocation[]
  /** Steering files offered as `/name`: every file the project uses except `always` ones (already in context) */
  steering: SlashSteeringItem[]
}

const EMPTY: SlashMenuSources = { invocations: [], steering: [] }

/**
 * What the composer's `/` menu lists besides modes, agents and folders (E8-6):
 * skills and plugin commands, and steering files. Re-read when skills, plugins
 * or steering change, and when the window regains focus.
 */
export function useSlashMenuSources(workspaceId: string | null | undefined, workingDirectory?: string, folderTrusted?: boolean): SlashMenuSources {
  const [sources, setSources] = React.useState<SlashMenuSources>(EMPTY)
  const requestRef = React.useRef(0)

  const refresh = React.useCallback(async () => {
    const api = window.electronAPI
    if (!workspaceId || !api) {
      setSources(EMPTY)
      return
    }
    const request = ++requestRef.current
    const [invocations, steering] = await Promise.all([
      api.listSlashInvocations?.(workspaceId, workingDirectory).catch((error: unknown) => {
        console.warn('[useSlashMenuSources] Failed to list skills and commands:', error)
        return [] as SlashInvocation[]
      }) ?? Promise.resolve([] as SlashInvocation[]),
      api.listSteering?.(workspaceId, workingDirectory ?? null).then(
        result => result.files
          .filter(file => !file.overridden && file.inclusion !== 'always')
          .map((file): SlashSteeringItem => ({ name: file.name, ...(file.description ? { description: file.description } : {}) })),
        (error: unknown) => {
          console.warn('[useSlashMenuSources] Failed to list steering files:', error)
          return [] as SlashSteeringItem[]
        },
      ) ?? Promise.resolve([] as SlashSteeringItem[]),
    ])
    if (request !== requestRef.current) return
    // Keep the same object when nothing changed, so the menu does not rebuild on every focus
    setSources(current => JSON.stringify(current) === JSON.stringify({ invocations, steering }) ? current : { invocations, steering })
    // Trusting the folder turns its command files on (MSH-10): list again
  }, [workspaceId, workingDirectory, folderTrusted])

  React.useEffect(() => {
    void refresh()
    const api = window.electronAPI
    const offs = [
      api?.onSkillsChanged?.((changed) => { if (changed === workspaceId) void refresh() }),
      api?.onPluginsChanged?.((changed) => { if (changed === workspaceId) void refresh() }),
      api?.onSteeringChanged?.((changed) => { if (changed === workspaceId) void refresh() }),
      // Command files (MSH-10): the server watches their folders
      api?.onCommandFilesChanged?.((changed) => { if (changed === workspaceId) void refresh() }),
    ]
    const onFocus = () => { void refresh() }
    window.addEventListener('focus', onFocus)
    return () => {
      window.removeEventListener('focus', onFocus)
      for (const off of offs) off?.()
    }
  }, [refresh, workspaceId])

  return sources
}
