/** The keys of memory services (#2083) lie among the secrets of their area, under names that no connection to a business system can have. `agent-memory/service/keys.ts` gives and reads them. */
const FRONT = 'memory:'
export const secretOfMemoryService = (kind: string): string => `${FRONT}${kind}`
export const isMemoryServiceKey = (name: string): boolean => name.startsWith(FRONT)
