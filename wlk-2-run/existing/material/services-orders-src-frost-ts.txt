/** Plants freeze on the way. From 1 December to 15 February the parcels with plants stay here. */
export function isFrostTime(date: Date): boolean {
  const [month, day] = [date.getUTCMonth() + 1, date.getUTCDate()]
  return month === 12 || month === 1 || (month === 2 && day <= 15)
}
