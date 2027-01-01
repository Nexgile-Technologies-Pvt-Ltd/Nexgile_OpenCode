/** Start runs of a Nexgile Agent Runtime, wait for them and follow them, from Node, Bun or a page. It needs no other package. */
export { Agent, type AgentOptions, type BeginOptions, Pieces, type SendOptions, Talk, Task, type TaskFile } from './agents.ts'
export type * from './api.ts'
export { Guard, type GuardMore, type GuardOptions } from './guard.ts'
export { Memory, type Owner, type Remembered } from './memory.ts'
export { Area, type FileOnItsWay, type Result, Run, type RunEvent, Runtime, type RuntimeOptions, type SendFileOptions, SentFile, type StartOptions } from './runtime.ts'
export { FileRefused, NexgileError, NotReached, Refused, RunFailed, Stopped, TookTooLong, WrongSignature } from './errors.ts'
export type { Fetch, Waiting } from './line.ts'
export { checkWebhook, type WebhookCall, type WebhookOptions } from './webhooks.ts'
