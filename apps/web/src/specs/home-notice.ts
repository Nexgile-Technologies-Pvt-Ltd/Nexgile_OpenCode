/**
 * SPJ-2: a sentence for the next Specs home of an organisation, shown once (a project archived from its settings says
 * there that it was archived and until when it can be restored). Kept for the tab only; nothing is stored.
 */
const notices = new Map<string, string>()

export function setHomeNotice(orgId: string, message: string): void {
  notices.set(orgId, message)
}

/** The waiting sentence of `orgId`, left in place (`clearHomeNotice` takes it away once it is shown). */
export function peekHomeNotice(orgId: string): string | null {
  return notices.get(orgId) ?? null
}

export function clearHomeNotice(orgId: string): void {
  notices.delete(orgId)
}
