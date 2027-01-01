/** What asks for a workspace, as the line knows it (`workspace_line.subject`). One of each is in line or at work at the same moment. */

/** An answer of the agent in a chat. */
export const chatSubject = (messageId: string): string => `chat:${messageId}`
/** An agent job (specs/agent-jobs). */
export const jobSubject = (jobId: string): string => `job:${jobId}`
/** The test agent's work on a test run (testing/agent-run.ts), one test case after the other. */
export const testSubject = (agentRunId: string): string => `test:${agentRunId}`
/** A walk of the test agent through a program (specs/lost-programs). */
export const sessionSubject = (sessionId: string): string => `session:${sessionId}`
/** An answer of Studio's assistant (studio/assistant). */
export const studioSubject = (messageId: string): string => `studio:${messageId}`
/** A cloud run of a work item (handoff). */
export const cloudSubject = (runId: string): string => `cloud:${runId}`
/** A thread that somebody started from outside the app (cowork/threads). */
export const outsideSubject = (threadId: string): string => `outside:${threadId}`
/** A step of an automatic review (review/run.ts). */
export const reviewSubject = (reviewId: string): string => `review:${reviewId}`
/** A search of a whole repository (security/search/run.ts). */
export const codeSearchSubject = (searchId: string): string => `search:${searchId}`
/** A workspace that a person or a wake asked for in Cowork. */
export const workspaceSubject = (workspaceId: string): string => `workspace:${workspaceId}`
/** What came in for tasks of a Cowork workspace, all of it together (cowork/task-starts, AUT-1). */
export const tasksSubject = (workspaceId: string): string => `tasks:${workspaceId}`
