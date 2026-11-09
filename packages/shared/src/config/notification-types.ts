/**
 * Desktop notification types. Each one has its own switch in Settings > App,
 * under the "Desktop notifications" master switch.
 *
 * - needsInput: the agent is waiting on you (a permission, a credential, a plan to accept)
 * - success: a task finished
 * - failure: a task stopped on an error
 */

export type NotificationKind = 'needsInput' | 'success' | 'failure';

export const NOTIFICATION_KINDS: readonly NotificationKind[] = ['needsInput', 'success', 'failure'];

export type NotificationTypeSettings = Record<NotificationKind, boolean>;

export function isNotificationKind(value: unknown): value is NotificationKind {
  return typeof value === 'string' && (NOTIFICATION_KINDS as readonly string[]).includes(value);
}

/** Fill in missing or invalid entries: every type is on unless it was turned off. */
export function resolveNotificationTypeSettings(stored: unknown): NotificationTypeSettings {
  const source = stored !== null && typeof stored === 'object' ? stored as Record<string, unknown> : {};
  const settings = {} as NotificationTypeSettings;
  for (const kind of NOTIFICATION_KINDS) {
    settings[kind] = source[kind] !== false;
  }
  return settings;
}
