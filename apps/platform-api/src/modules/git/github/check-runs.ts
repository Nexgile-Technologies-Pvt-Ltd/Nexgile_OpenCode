/**
 * END-5 (#2215): a check run that GitHub made and whose answer got lost. With a second one beside it, the first stays "queued" on
 * the commit for good. So whoever does not know the id of a check run asks for it before making one: `external_id` is our own id of
 * what the check is about. One that is completed is not taken: a check that somebody starts again gets a new run.
 */
interface CheckRuns {
  check_runs?: Array<{ id?: unknown; name?: unknown; external_id?: unknown; status?: unknown }>
}

/** The id of the unfinished check run of this commit that is about `externalId`; null: there is none. `read` asks GitHub for a path below the repository. */
export async function checkRunThere(
  read: (path: string, query: Record<string, string | number>) => Promise<unknown>,
  { headSha, name, externalId }: { headSha: string; name: string; externalId: string },
): Promise<number | null> {
  const said = (await read(`/commits/${encodeURIComponent(headSha)}/check-runs`, { check_name: name, filter: 'all', per_page: 100 })) as CheckRuns | null
  const ours = (Array.isArray(said?.check_runs) ? said.check_runs : []).find((run) => run.name === name && run.external_id === externalId && run.status !== 'completed')
  return typeof ours?.id === 'number' ? ours.id : null
}
