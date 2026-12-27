/** The greeting for the hour on the person's clock. */
export function greetingKey(hour: number): { named: string; plain: string } {
  if (hour >= 5 && hour < 12) return { named: 'web.home.greeting.morning', plain: 'web.home.greeting.morningPlain' }
  if (hour >= 12 && hour < 18) return { named: 'web.home.greeting.afternoon', plain: 'web.home.greeting.afternoonPlain' }
  if (hour >= 18) return { named: 'web.home.greeting.evening', plain: 'web.home.greeting.eveningPlain' }
  return { named: 'web.home.greeting.night', plain: 'web.home.greeting.nightPlain' }
}
