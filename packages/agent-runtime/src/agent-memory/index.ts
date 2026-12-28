/** What agents remember from one case for the next one (#1773), and what people see and change of it (#2082). */
export { type BegunDeletion, deleteOnward } from './deletions.ts'
export { MemoryDesk, type MemoryDeed, type MemoryGrowth, type MemoryQuestion, type MemorySubject, type SameSubject, type ShownEntry, type ShownListed, type ShownMemory } from './desk.ts'
export { type AgentMemory, type AgentMemoryOptions, fillMemory, type MemoryEntry, type MemoryPlace, MOST_ENTRIES, MOST_RECALLED, MOST_TEXT, type Recalled, type Remember, type Remembered, StoredAgentMemory } from './memory.ts'
export { type MemoryPeople, type OwnDeed, type OwnEntry, OwnMemory, type OwnPerson, type OwnValue, ownValues, type PersonLink } from './own.ts'
export { type OwnFileEntry, ownAsMarkdown } from './own-file.ts'
