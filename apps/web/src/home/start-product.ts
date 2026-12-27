import { createIdempotencyKey } from '@nexgile/platform-client'
import { canCreateWorkspace } from '../cloud/agents/agents-model'
import { chatDeps, starter } from '../cloud/agents/chat-launch'
import { defaultSettings } from '../cloud/agents/chat-settings'
import { flagsStore } from '../shell/flags'
import { navigateShell, workspaceReturnUrl } from '../shell/router'
import { orgBySlug, sessionStore } from '../shell/session'
import { handOver, type HomeDraft } from './draft'
import { startPath } from './products'
import type { HomeProduct } from './suggest-product'

/** Both Enter and the product cards go through the same explicit user action. */
export function startProduct(slug: string, product: HomeProduct, draft: HomeDraft) {
  if (product === 'agents' && draft.text.trim() && !draft.repository && !draft.isWhereAsked) {
    const org = orgBySlug(slug)
    const userId = sessionStore.snapshot().session?.user.id
    if (userId && org && !org.suspended && canCreateWorkspace(org.role)) {
      const request = {
        fromHome: true, owner: `${userId}/${org.orgId}`, text: draft.text, files: draft.files ?? [],
        repository: null, settings: defaultSettings(), key: createIdempotencyKey(),
      }
      // Reuse a mounted Cowork document. A full page load would discard the in-memory send.
      const target = workspaceReturnUrl() ?? `/o/${encodeURIComponent(slug)}/agents/open`
      const current = starter.getSnapshot()
      const repeated = current?.request.fromHome && !current.problem && !current.href && current.request.owner === request.owner
        && current.request.text === request.text && current.request.files === request.files
      if (repeated || starter.begin(request, chatDeps(org.orgId, slug, userId, flagsStore.isOn(org.orgId, 'cloud.workspace.create')))) {
        navigateShell(target)
        return
      }
    }
  }
  // Repository selection, files without a prompt, and the other products have their own editors.
  handOver(product, slug, draft)
  navigateShell(startPath(slug, product))
}
