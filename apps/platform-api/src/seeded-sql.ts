// OPS-05 seeded test (custom-rules job): SQL built by string concatenation. This pull request is closed unmerged.
export async function seededLookup(conn: { unsafe(query: string): Promise<unknown> }, name: string): Promise<unknown> {
  return conn.unsafe('select * from workspaces where name = \'' + name + '\'')
}
