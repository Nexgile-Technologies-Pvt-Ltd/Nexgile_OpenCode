/**
 * MCP servers that are the product's own, which an organisation's list of allowed MCP servers
 * (`allowedMcpServers`) is not about (#1298).
 *
 * The list says which servers people may add to a workspace. The Specs source that the platform makes for an
 * Ask the agent chat or for a Specs agent job is no such server: it is how the Specs agent reads Specs. Matched
 * against the list like the others, it was left out for every organisation that manages the list, and the agent
 * answered without a document, a suggestion or a way to report a security finding.
 *
 * A source counts only while the code that made it says so, by its workspace folder, its folder name and the address
 * it was made with. A folder of the same name that somebody wrote, or the same folder with another address, is
 * matched against the list like every other source. Kept in this process alone: nothing on disk can claim it.
 */

const own = new Map<string, string>();

const keyOf = (workspaceRootPath: string, slug: string): string => `${workspaceRootPath.replace(/[\\/]+$/, '')}\n${slug}`;

/** The source `slug` of the workspace is the product's own while it has the address `url`; `null` takes that back. */
export function setProductMcpServer(workspaceRootPath: string, slug: string, url: string | null): void {
  if (url === null) own.delete(keyOf(workspaceRootPath, slug));
  else own.set(keyOf(workspaceRootPath, slug), url);
}

/** Whether the source is one the product made itself and still has the address it was made with. */
export function isProductMcpServer(workspaceRootPath: string, slug: string, url: string | undefined): boolean {
  return url !== undefined && own.get(keyOf(workspaceRootPath, slug)) === url;
}
