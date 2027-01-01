/**
 * What the buttons last put into each box of the agent (`openChatWithSkill`): the request, and the skill they chose (null: none), by the key of
 * its store. A request that stands there as it was gives way to the next one. It is kept with the words of the box when the page is loaded
 * again (`kept-words.ts`): else it would count as the person's own, and stay below the next request.
 */
export interface Filled {
  request: string
  skillId: string | null
}

export const lastFilled = new Map<string, Filled>()
