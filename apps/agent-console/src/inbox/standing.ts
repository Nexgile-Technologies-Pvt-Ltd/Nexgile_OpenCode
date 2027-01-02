/** What people have said and not taken back. */
export const standing = <One extends { takenBackAt: string | null }>(decisions: readonly One[]): One[] => decisions.filter(({ takenBackAt }) => takenBackAt === null)
