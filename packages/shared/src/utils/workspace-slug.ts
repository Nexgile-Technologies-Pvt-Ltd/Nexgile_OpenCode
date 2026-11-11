/**
 * Browser-safe workspace slug extraction (no Node.js dependencies).
 *
 * Use this module in renderer/browser contexts. For Node.js contexts that need
 * plugin manifest reading, use ./workspace.ts instead.
 */

/**
 * Folder that holds a workspace's data inside the folder the user picked. A workspace
 * created at `<folder>` keeps everything in `<folder>/.nexgile/` and that path is its
 * rootPath, so the picked folder itself shows only `.nexgile` (as in Nexgile Code).
 * Workspaces made before this keep their data directly in their folder.
 */
export const WORKSPACE_DATA_DIR = '.nexgile';

/**
 * The name of the folder a workspace lives in: the last path component, or the one above
 * it when the root is a `.nexgile` data folder. Every workspace id derived from a path
 * (slugs, source credential keys, project/page/automation workspace ids) goes through
 * this, so workspaces in `<a>/.nexgile` and `<b>/.nexgile` never share an id.
 */
export function workspaceFolderName(rootPath: string): string {
  const pathParts = rootPath.split(/[\\/]/).filter(Boolean);
  const last = pathParts[pathParts.length - 1];
  if (last === WORKSPACE_DATA_DIR && pathParts.length > 1) return pathParts[pathParts.length - 2]!;
  return last ?? '';
}

/**
 * Extract workspace slug from a path (browser-safe, no filesystem access).
 *
 * Returns the workspace's folder name (see workspaceFolderName), or the fallback ID if the
 * path has no components.
 */
export function extractWorkspaceSlugFromPath(rootPath: string, fallbackId: string): string {
  return workspaceFolderName(rootPath) || fallbackId;
}
