/**
 * Metrics of the messages on phones and computers (EVR-1). Suggested alerts: `push_sends_total{result="refused"}` above 5% of the
 * sends over 30 minutes (ticket: a push service does not know our key, or it changed its rules); the 95th percentile of
 * `push_seconds{kind="waits"}` above 5 for 30 minutes (ticket: the jobs or a push service are slow).
 */
import type { Counter, Histogram, MetricsRegistry } from '../../observability/metrics.ts'

export interface PushMetrics {
  /** push_messages_total{kind,result}: `sent`, or why nobody was told (`read`, `looking`, `over`, `turned_off`, …). */
  messages: Counter
  /** push_sends_total{service,result}: what the push services answered (`sent`, `gone`, `later`, `refused`). */
  sends: Counter
  /** push_seconds{kind}: from the notification to the push service that took it. */
  seconds: Histogram
  /** push_answers_total{result}: answers given in a message. */
  answers: Counter
}

const byRegistry = new WeakMap<MetricsRegistry, PushMetrics>()

export function createPushMetrics(registry: MetricsRegistry): PushMetrics {
  let m = byRegistry.get(registry)
  if (!m) {
    m = {
      messages: registry.counter('push_messages_total', 'Messages for phones and computers, by kind and what became of them.', ['kind', 'result']),
      sends: registry.counter('push_sends_total', 'Requests to the push services of the browsers, by service and answer.', ['service', 'result']),
      seconds: registry.histogram('push_seconds', 'Seconds from a notification until a push service took its message.', ['kind'], [0.5, 1, 2, 3, 5, 10, 30, 60, 300]),
      answers: registry.counter('push_answers_total', 'Answers to a question given in a message, by what became of them.', ['result']),
    }
    byRegistry.set(registry, m)
  }
  return m
}
