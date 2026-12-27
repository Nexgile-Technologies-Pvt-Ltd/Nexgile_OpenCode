/** Whether a person put the list of what is to set up away, per organisation, in this browser. Storage that is refused hides nothing. */
const keyOf = (orgId: string, userId: string) => `nexgile.home.setup-hidden.${orgId}.${userId}`

export function isSetupHidden(orgId: string, userId: string): boolean {
  try {
    return localStorage.getItem(keyOf(orgId, userId)) === '1'
  } catch {
    return false
  }
}

export function setSetupHidden(orgId: string, userId: string, hidden: boolean): void {
  try {
    if (hidden) localStorage.setItem(keyOf(orgId, userId), '1')
    else localStorage.removeItem(keyOf(orgId, userId))
  } catch {
    // it is shown again next time
  }
}
