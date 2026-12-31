/**
 * Whose programs the agent's computer use works on here: the person's own computer (the desktop app), the screen of the
 * cloud workspace (MCH-7, while it has one), or none, where nothing of computer use is shown.
 */
import { useAtomValue } from 'jotai'
import type { ComputerUsePlace } from '@nexgile/shared/computer-use/types'
import { workspaceScreenAtom } from '@/atoms/workspace-screen'
import { useHostCapabilities } from '@/host'

export function useComputerUse(): ComputerUsePlace | null {
  const host = useHostCapabilities()
  const hasScreen = useAtomValue(workspaceScreenAtom) !== null
  if (!host.isMethodAvailable('getComputerUseSettings')) return null
  return hasScreen ? 'workspace' : host.computerUse ? 'computer' : null
}
