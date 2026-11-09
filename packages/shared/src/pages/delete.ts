/**
 * Delete a page's local folder (content, data and grants go with it).
 *
 * Pages are no longer published online (issue #4: local export replaced the
 * upstream publication service), so deleting is purely local. A page that
 * was published before still carries its old share pointer; that public copy
 * lives on the upstream service and cannot be removed from here, which the
 * outcome reports so the caller can say so.
 */

import { deletePage, loadPageConfig } from './storage.ts';

export interface DeletePageOutcome {
  /** True when the page had been published online and that copy may still exist */
  publicCopyMayRemain: boolean;
}

export async function deleteLocalPage(workspaceRootPath: string, pageSlug: string): Promise<DeletePageOutcome> {
  const publicCopyMayRemain = Boolean(loadPageConfig(workspaceRootPath, pageSlug)?.share);
  try {
    deletePage(workspaceRootPath, pageSlug);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Deleting the local page folder failed: ${detail}`);
  }
  return { publicCopyMayRemain };
}
