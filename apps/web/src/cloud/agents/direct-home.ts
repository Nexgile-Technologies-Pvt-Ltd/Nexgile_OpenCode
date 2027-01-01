import type { HomeDraft } from '../../home/draft'
import { currentPath, navigateShell, workspaceReturnUrl } from '../../shell/router'
import { coworkPath } from './agents-model'

type Entry = { owner: string; draft: HomeDraft; started: boolean }
let queued: Entry | null = null
const listeners = new Set<() => void>()

export function onHomeMessage(consumer: () => void) {
  listeners.add(consumer)
  return () => { listeners.delete(consumer) }
}

export async function openDirectChat(userId: string, orgId: string, slug: string, draft: HomeDraft) {
  const owner = userId + '/' + orgId
  const target = coworkPath(slug)
  const previous = workspaceReturnUrl()
  // A connected runner owns its document. A submitted Home message can
  // cross that one reload in this tab only, never in the address.
  if (previous && !previous.startsWith(target)) {
    const from = currentPath()
    try {
      const files = await Promise.all((draft.files ?? []).map(async file => {
        // only here: the app's first load imports this module
        const { attachmentOf } = await import('./chat-files')
        const { name, mimeType, base64 } = await attachmentOf(file)
        return { name, mimeType, base64 }
      }))
      if (from !== currentPath() || previous !== workspaceReturnUrl()) return false
      sessionStorage.setItem('cowork-submit/' + owner, JSON.stringify({ ...draft, files, until: Date.now() + 60_000 }))
    }
    catch { return false }
  } else {
    const entry: Entry = { owner, draft, started: false }
    queued = entry
    // The reply can start streaming while the sidebar and editor load.
    // Whichever arrives first claims the submission, exactly once.
    if (!draft.repository && !draft.isWhereAsked && draft.text.trim()) void import('./chat-books').then(({ chatBookFor }) => {
      if (queued !== entry) return
      const book = chatBookFor(userId, orgId)
      entry.started = true
      return book.ask({ text: draft.text, files: draft.files ?? [] }, true)
    }).catch(() => { /* The mounted composer still consumes any unclaimed draft. */ })
  }
  navigateShell(target)
  listeners.forEach(listener => listener())
  return true
}

export function takeHomeMessage(owner: string): HomeDraft | null {
  if (queued?.owner !== owner) {
    try {
      const key = 'cowork-submit/' + owner
      const raw = sessionStorage.getItem(key)
      if (!raw) return null
      sessionStorage.removeItem(key)
      const submitted = JSON.parse(raw)
      if (submitted.until > Date.now() && typeof submitted.text === 'string') {
        const files = (submitted.files ?? []).map((file: { name: string; base64: string; mimeType: string }) =>
          new File([Uint8Array.from(atob(file.base64), c => c.charCodeAt(0))], file.name, { type: file.mimeType }))
        return { text: submitted.text, files, repository: submitted.repository ?? null, isWhereAsked: !!submitted.isWhereAsked }
      }
    } catch { /* A missing or invalid submission must never start a chat. */ }
    return null
  }
  const draft = queued.started ? null : queued.draft
  queued = null
  return draft
}

export function forgetHomeMessage() {
  queued = null
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith('cowork-submit/')) sessionStorage.removeItem(key)
    }
  } catch { /* No tab storage. */ }
}

export function previewHomeMessage(owner: string) {
  return queued?.owner === owner && !queued.draft.repository && !queued.draft.isWhereAsked ? queued.draft.text : undefined
}
