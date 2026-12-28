/** "Good evening, Olivia", for the hour on the person's clock; without a name when nobody told it. */
export function greetingFor(t: (key: string, values?: Record<string, unknown>) => string, displayName: string | null | undefined, now: Date | number): string {
  const greeting = greetingKey(new Date(now).getHours())
  const name = displayName?.trim().split(/\s+/)[0] ?? ''
  return name ? t(greeting.named, { name }) : t(greeting.plain)
}

/** The greeting for the hour on the person's clock. */
export function greetingKey(hour: number): { named: string; plain: string } {
  if (hour >= 5 && hour < 12) return { named: 'web.home.greeting.morning', plain: 'web.home.greeting.morningPlain' }
  if (hour >= 12 && hour < 18) return { named: 'web.home.greeting.afternoon', plain: 'web.home.greeting.afternoonPlain' }
  if (hour >= 18) return { named: 'web.home.greeting.evening', plain: 'web.home.greeting.eveningPlain' }
  return { named: 'web.home.greeting.night', plain: 'web.home.greeting.nightPlain' }
}
