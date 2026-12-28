/** The number of an attempt as the Runtime gives it: a UUID of version 7, which begins with the time when the attempt began. */
export function attemptOf(index: number, at: Date | string): string {
  const time = new Date(at).getTime().toString(16).padStart(12, '0')
  return `${time.slice(0, 8)}-${time.slice(8)}-7000-8000-${index.toString(16).padStart(12, '0')}`
}
