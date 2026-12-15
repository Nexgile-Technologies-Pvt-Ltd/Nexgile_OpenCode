/**
 * Notification and email metrics (PLT-12 step 16). Suggested alerts (OPS-04): `email_outbox_pending` above 1,000 for
 * 15 minutes (page: the provider is down or the limit too low); `emails_sent_total{result="failed"}` above 5% of
 * sends over 30 minutes (ticket); `email_suppressed_total{reason="complaint"}` above 0.1% of sends in a day (ticket:
 * sender reputation).
 */
import type { Counter, Gauge, Histogram, MetricsRegistry } from '../observability/metrics.ts'

export interface NotificationMetrics {
  /** notifications_created_total{type}: in-app notifications written. */
  created: Counter
  /** emails_sent_total{template,result}: send attempts by result (`sent`, `retry`, `failed`, `suppressed`, `cancelled`, `deferred`). */
  sent: Counter
  /** email_outbox_pending: outbox rows waiting to be sent (set by every run of `email.send`). */
  pending: Gauge
  /**
   * email_outbox_oldest_seconds: how long the oldest due row has waited past its `send_after` (0 when none is due; set
   * by every run of `email.send`). OPS-08's L9 holds it under 2 minutes at beta load.
   */
  oldestSeconds: Gauge
  /** email_send_seconds: how long the provider took to accept a message. */
  sendSeconds: Histogram
  /** email_suppressed_total{reason}: addresses added to the suppression list. */
  suppressed: Counter
  /** notification_streams_open: open `me.notifications.stream` connections of this instance. */
  streamsOpen: Gauge
}

const byRegistry = new WeakMap<MetricsRegistry, NotificationMetrics>()

export function createNotificationMetrics(registry: MetricsRegistry): NotificationMetrics {
  let m = byRegistry.get(registry)
  if (!m) {
    m = {
      created: registry.counter('notifications_created_total', 'In-app notifications written, by type.', ['type']),
      sent: registry.counter('emails_sent_total', 'Email send attempts, by template (the type, or digest) and result.', ['template', 'result']),
      pending: registry.gauge('email_outbox_pending', 'Emails waiting in the outbox (pending, due or not).'),
      oldestSeconds: registry.gauge('email_outbox_oldest_seconds', 'Seconds the oldest due email has waited in the outbox past its send time (0 when none is due).'),
      sendSeconds: registry.histogram('email_send_seconds', 'Time the email provider took to accept a message.', [], [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10]),
      suppressed: registry.counter('email_suppressed_total', 'Addresses added to the suppression list, by reason.', ['reason']),
      streamsOpen: registry.gauge('notification_streams_open', 'Open notification streams (Server-Sent Events) of this instance.'),
    }
    byRegistry.set(registry, m)
  }
  return m
}
