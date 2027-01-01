/** A chat as a Markdown file, saved where the person picks: in the chat's menu, and beside "Go on on my computer" in the web app (CLI-6). */
import type { TFunction } from 'i18next'
import { toast } from 'sonner'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { showFileLabel } from '@/lib/file-place'
import { hostShowsSavedFiles } from '@/host'

type ChatCopy = {
  markdown: { success: true; markdown: string; fileName: string } | { success: false; error?: string }
  html: { success: true; html: string; baseName: string } | { success: false; error?: string }
  path: { success: true; path: string } | { success: false; error?: string }
}
const AS_COMMAND = { markdown: 'exportMarkdown', html: 'exportHtml', path: 'copyPath' } as const

/** A chat to take along. Whoever sees the chat may have it: a server that is older than this page answers it only to whoever works there. */
export async function chatCopy<As extends keyof ChatCopy>(sessionId: string, as: As): Promise<ChatCopy[As] | undefined> {
  if (window.electronAPI.isChannelAvailable(RPC_CHANNELS.sessions.GET_COPY)) return await (window.electronAPI.getSessionCopy as (sessionId: string, as: As) => Promise<ChatCopy[As]>)(sessionId, as)
  return await window.electronAPI.sessionCommand(sessionId, { type: AS_COMMAND[as] }) as ChatCopy[As] | undefined
}

export async function exportChatMarkdown(sessionId: string, t: TFunction): Promise<void> {
  try {
    const result = await chatCopy(sessionId, 'markdown')
    if (!result?.success) {
      toast.error(t('toast.exportFailed'), { description: (result && 'error' in result && result.error) || t('toast.unknownError') })
      return
    }
    const saved = await window.electronAPI.saveTextFile({
      defaultFileName: result.fileName,
      content: result.markdown,
      title: t('sessionMenu.exportMarkdownTitle'),
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    })
    if (!saved) return // cancelled
    toast.success(t('toast.chatExported'), {
      description: saved.filePath,
      action: hostShowsSavedFiles() ? {
        label: showFileLabel(t),
        onClick: () => { void window.electronAPI.showInFolder(saved.filePath) },
      } : undefined,
    })
  } catch (error) {
    toast.error(t('toast.exportFailed'), { description: error instanceof Error ? error.message : String(error) })
  }
}
