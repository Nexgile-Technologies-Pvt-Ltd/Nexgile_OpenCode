import { createIdempotencyKey } from '@nexgile/platform-client'
import { i18n } from '@nexgile/shared/i18n'
import { toast } from '@/lib/host-toast'
import { canCreateWorkspace } from '../cloud/agents/agents-model'
import { chatDeps, starter } from '../cloud/agents/chat-launch'
import { openDirectChat } from '../cloud/agents/direct-home'
import { defaultSettings } from '../cloud/agents/chat-settings'
import { flagsStore } from '../shell/flags'
import { spaceWording } from '../shell/space-wording'
import { navigateShell, workspaceReturnUrl } from '../shell/router'
import { orgBySlug, sessionStore } from '../shell/session'
import { handOver, type HomeDraft } from './draft'
import { startPath } from './products'
import type { HomeProduct } from './suggest-product'

/** A question for a number goes to Ask of the company map (USE-10), which needs no workspace: its page asks it at once. */
export function startAsk(slug: string, text: string) {
  handOver('map', slug, { text })
  navigateShell(`/o/${encodeURIComponent(slug)}/map/ask`)
}

/** Both Enter and the product cards go through the same explicit user action. */
export function startProduct(slug: string, product: HomeProduct, draft: HomeDraft) {
  if (product === 'agents' && (draft.text.trim() || draft.files?.length || draft.repository || draft.isWhereAsked)) {
    const org = orgBySlug(slug)
    const userId = sessionStore.snapshot().session?.user.id
    if (userId && org && !org.suspended && canCreateWorkspace(org)) {
      // Failure to carry a draft across a document switch must never silently
      // change a direct conversation into a paid workspace task.
      if (flagsStore.readOffByDefault(org.orgId, 'cloud.cowork.direct') !== 'off') {
        void openDirectChat(userId, org.orgId, slug, draft).then(opened => {
          if (!opened) toast.error(i18n.t('cloud.cowork.direct.transferFailed', spaceWording(org)))
        })
        return
      }
      if (draft.isWhereAsked || !draft.text.trim()) {
        handOver(product, slug, draft)
        navigateShell(startPath(slug, product))
        return
      }
      const request = {
        fromHome: true, owner: `${userId}/${org.orgId}`, text: draft.text, files: draft.files ?? [],
        repository: draft.repository ?? null, settings: defaultSettings(), key: createIdempotencyKey(),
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
  // An empty card opens the product without creating a session.
  handOver(product, slug, draft)
  navigateShell(startPath(slug, product))
}
