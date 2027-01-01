/**
 * CLI-4: a workspace in the editor and the terminal of the person's own computer, which reach it with SSH (docs/cloud/ssh.md): what the shared app asks for
 * (`HostComputerEditor`: **VS Code on your computer** in the menus of files, chats and threads, and below a file), and for what the question that follows is asked.
 *
 * It is offered where the feature is on, the person may change files and use the terminal here, their organisation allows it, and they sit at a computer.
 */
import { useEffect, useSyncExternalStore } from 'react'
import { exactTunnelHost, TUNNEL_HOST_END } from '@nexgile/platform-client'
import type { HostComputerEditor, HostEditorPlace } from '@/host/types'
import { deviceIs } from '../../push/device'
import { useSetFlag } from '../../shell/flags'
import type { VisitClient } from '../published/visit'

export interface ComputerEditor {
  host: HostComputerEditor
  /** What they want to open there; null: nothing is asked. */
  usePlace(): HostEditorPlace | null
  close(): void
}

interface ComputerEditorPlace { client: Pick<VisitClient, 'call'>; orgId: string; isAllowed: boolean; device?: Parameters<typeof deviceIs>[0] }

export function workspaceComputerEditor({ client, orgId, isAllowed, device = navigator }: ComputerEditorPlace): ComputerEditor {
  const mayAsk = isAllowed && deviceIs(device).kind === 'computer'
  const heard = new Set<() => void>()
  const listen = (hear: () => void) => { heard.add(hear); return () => { heard.delete(hear) } }
  let now: { isOn: boolean; place: HostEditorPlace | null } = { isOn: false, place: null }
  const set = (next: Partial<typeof now>) => {
    now = { ...now, ...next }
    for (const hear of [...heard]) hear()
  }
  let wasAsked = false
  const ask = () => {
    if (wasAsked) return
    wasAsked = true
    // one question for all the menus; whoever could not be answered is asked again when the next menu opens
    client.call('tunnels.rules', { params: { orgId } }).then(({ rules }) => set({ isOn: rules.isOn }), () => { wasAsked = false })
  }
  const useIsOffered = (): boolean => {
    const isWanted = useSetFlag('cloud.tunnels', orgId) && mayAsk
    const { isOn } = useSyncExternalStore(listen, () => now)
    useEffect(() => { if (isWanted) ask() }, [isWanted])
    return isWanted && isOn
  }
  return {
    host: { useIsOffered, open: (place = {}) => set({ place }) },
    usePlace: () => useSyncExternalStore(listen, () => now).place,
    close: () => set({ place: null }),
  }
}

/** The name under which ssh knows the workspace once `nexgile cloud ssh-config` ran. */
export const sshName = (workspace: { id: string; name: string }): string => exactTunnelHost(workspace) + TUNNEL_HOST_END

/** What opens the file or the folder in VS Code over SSH: a path with a line at its end is a file there, and any other one a folder. */
export function vsCodeLink(name: string, { folder, file, line = 1, column = 1 }: HostEditorPlace): string {
  const path = (file ?? folder ?? '/').split('/').map(encodeURIComponent).join('/')
  return `vscode://vscode-remote/ssh-remote+${name}${path.startsWith('/') ? '' : '/'}${path}${file === undefined ? '' : `:${line}:${column}`}`
}
