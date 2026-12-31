/** What the key of one example may do (TLK-3): one or a few things with one workflow or one agent of a package, and nothing else. docs/agents/ready-code.md */

/**
 * `start`: begins runs of this workflow over REST, follows those that it has begun, and reads how they ended. `files`: hands in files for them.
 * `ask`: asks for this workflow over A2A, for itself. `answer`: the same in the name of the person who made the key, and answers the questions that this
 * person may answer. `talk`: talks with this agent over A2A in the name of that person. `tool`: uses it as a tool over MCP.
 * None of them ever says yes or no to an approval: that is for people, in the inbox.
 */
export const PROGRAM_MAY = ['start', 'files', 'ask', 'answer', 'talk', 'tool'] as const
export type ProgramMay = (typeof PROGRAM_MAY)[number]
/** What a key can be made for, by what it is for. */
export const MAY_OF = { workflow: ['start', 'files', 'ask', 'answer', 'tool'], agent: ['talk', 'tool'] } as const satisfies Record<'workflow' | 'agent', readonly ProgramMay[]>
/** These go over A2A, so whoever looks after it has to have opened the workflow or the agent for others. */
export const OVER_A2A: readonly ProgramMay[] = ['ask', 'answer', 'talk']
/** And these in the name of the person who made the key. */
export const IN_THEIR_NAME: readonly ProgramMay[] = ['answer', 'talk']

export interface ProgramGrant {
  package: string
  kind: 'workflow' | 'agent'
  /** The id of the workflow or of the agent in the package. */
  name: string
  may: ProgramMay[]
}
