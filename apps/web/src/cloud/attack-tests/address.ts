/** The addresses of the attack tests (SCN-6): `/o/:orgSlug/agents/attack-tests`, one target of them (`?target=…`), and one run (`/…/:runId`). */
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const idIn = (word: string | null): string | null => (word !== null && UUID.test(word) ? word.toLowerCase() : null)

export interface AttackTestsPlace {
  targetId?: string | null
  runId?: string | null
}

export function attackTestsPath(orgSlug: string, { targetId = null, runId = null }: AttackTestsPlace = {}): string {
  const params = new URLSearchParams({ ...(targetId && !runId && { target: targetId }) })
  return `/o/${encodeURIComponent(orgSlug)}/agents/attack-tests${runId ? `/${encodeURIComponent(runId)}` : ''}${params.size > 0 ? `?${params}` : ''}`
}

/** What stands behind `/agents/attack-tests`. `isWrong`: the path is not a run. */
export function placeOf(rest: string, search: string): Required<AttackTestsPlace> & { isWrong: boolean } {
  const params = new URLSearchParams(search)
  const word = rest.replace(/^\/+/, '').replace(/\/+$/, '')
  const runId = idIn(word)
  return { runId, targetId: runId ? null : idIn(params.get('target')), isWrong: word !== '' && !runId }
}
