/** TST-2.2: **Draft test cases** for the document on the page, from its menu and from the card "criteria have no test" (PGE-6). */
import { i18n } from '@nexgile/shared/i18n'
import { flagsStore } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { sessionStore } from '../../shell/session'
import { wordingOfSpace } from '../../shell/space-wording'
import type { SpecDocumentContext } from '../editor/registries'
import { draftTestCasesWithAgent, FEATURE_PAGE_REQUEST_KEY, FEATURE_REQUEST_KEY, requestTitle, watchDrawerClose } from './draft-with-agent'

/**
 * Opens the drawer on a new chat with the request (the spec's title and slug), the project's copy of the skill chosen, and this
 * document as the chip; nothing is sent. Without the spec's slug (its read failed) the request names this document instead.
 */
export async function draftTestCases(ctx: SpecDocumentContext): Promise<void> {
  const { orgId, projectId, specId } = ctx
  if (!specId && ctx.kind !== 'feature') return
  const from = typeof document === 'undefined' ? null : document.activeElement
  // Escape pressed while the spec is read keeps the drawer closed
  const watch = watchDrawerClose()
  // Outside the page's SpaceWording, so the request is worded for the document's space here
  const wording = () => wordingOfSpace(sessionStore.snapshot().session?.memberships, orgId)
  const requestOf = async (): Promise<string> => {
    // RUL-8: a feature document has no spec, and the drawer's chip names it
    if (!specId) return ctx.title && flagsStore.isSetOn(orgId, 'specs.full_depth') ? i18n.t(FEATURE_PAGE_REQUEST_KEY, { feature: requestTitle(ctx.title), ...wording() }) : i18n.t(FEATURE_REQUEST_KEY, wording())
    const spec = await platform.call('specs.specs.get', { params: { orgId, specId } }).catch(() => null)
    return spec ? i18n.t('specs.tests.draft.request', { spec: requestTitle(spec.title), slug: spec.slug, ...wording() }) : i18n.t('specs.tests.draft.requestHere', wording())
  }
  try {
    await draftTestCasesWithAgent({ orgId, projectId, request: await requestOf(), from, watch })
  } finally {
    watch.stop()
  }
}
