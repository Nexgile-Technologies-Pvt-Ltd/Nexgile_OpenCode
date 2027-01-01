import { workItemPath } from '../paths'

/** Where a work item opens, from the address of the page the person is on; null on a page outside its project (a shared document). */
export function workItemHref(name: string | null, pathname: string): string | null {
  const page = /^\/o\/([^/]+)\/specs\/([^/]+)\//.exec(pathname)
  const key = /^([A-Z][A-Z0-9]*-\d+)(?:\s|$)/.exec(name ?? '')?.[1]
  return page && key && key.startsWith(`${decodeURIComponent(page[2]!)}-`) ? workItemPath(decodeURIComponent(page[1]!), decodeURIComponent(page[2]!), key) : null
}
