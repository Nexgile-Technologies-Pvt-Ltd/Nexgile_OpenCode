/** A chat as a Markdown file, saved where the person picks: in the chat's menu, and beside "Go on on my computer" in the web app (CLI-6). */
import type { TFunction } from 'i18next'
import { toast } from 'sonner'
import { showFileLabel } from '@/lib/file-place'
import { hostShowsSavedFiles } from '@/host'

export async function exportChatMarkdown(sessionId: string, t: TFunction): Promise<void> {
  try {
    const result = await window.electronAPI.sessionCommand(sessionId, { type: 'exportMarkdown' }) as
      { success: true; markdown: string; fileName: string } | { success: false; error?: string } | undefined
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
