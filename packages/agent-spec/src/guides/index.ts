/** Where a guide is read: in the open repository, in English. On its own, so that a page with one link does not load every part of an area. */
export function guideAddress(guide: string): string {
  // `files#files-of-old-office-programs` is one chapter of it
  const [page, chapter] = guide.split('#')
  return `https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/agents/${page}.md${chapter ? `#${chapter}` : ''}`
}
