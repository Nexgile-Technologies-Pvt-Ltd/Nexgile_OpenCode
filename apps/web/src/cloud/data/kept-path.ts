/** The address of the pages that people keep (WIS-5), by itself: the menu of Cowork has it, and every page loads that menu first, without the words of the pages (`build/locale-split.ts`). */
export const keptPagesPath = (orgSlug: string, pageId: string | null = null): string => `/o/${encodeURIComponent(orgSlug)}/agents/data${pageId === null ? '' : `/${encodeURIComponent(pageId)}`}`
