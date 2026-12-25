/** Traces, numbers and records to the customer's own systems (CNS-5), docs/agents/telemetry.md. */
export { Follower, type FollowerOptions, type Receiver } from './follow.ts'
export { NotSent, post, type Post, type Target } from './post.ts'
export { type LogLine, LogSender } from './logs.ts'
export { eventCounter, MetricsSender, type MetricsSenderOptions, RANGES } from './metrics.ts'
export { AI, AI_NAMES_OF, LABELS, NAMES_VERSION, NUMBERS, OUR } from './names.ts'
export { type Service } from './otlp.ts'
export { recordStream, type RecordStreamOptions } from './record-stream.ts'
export { traces, type TracesOptions } from './traces.ts'
