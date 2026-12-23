/** The kill switches of TRC-8: `specs.knowledge_outline` (the map of a file) and `specs.knowledge_chapters` (what an agent writes of its chapters). */
export const KNOWLEDGE_OUTLINE_FLAG = 'specs.knowledge_outline'
export const KNOWLEDGE_CHAPTERS_FLAG = 'specs.knowledge_chapters'

type Switch = (orgId: string) => boolean

let switches: { outlines: Switch; chapters: Switch } = { outlines: () => true, chapters: () => true }

/** Hands in the switches (`createDeps`): the search, the tools and what an answer read ask the same ones. */
export function useOutlineSwitch(on: typeof switches): void {
  switches = on
}

/** Whether agents get the outline of a file and the places of more hits, and what they read is told. */
export const outlinesOn = (orgId: string): boolean => switches.outlines(orgId)
/** Whether the outline shows what an agent wrote of the chapters. */
export const chaptersOn = (orgId: string): boolean => switches.chapters(orgId)
