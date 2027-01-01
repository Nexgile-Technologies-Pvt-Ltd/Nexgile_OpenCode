/** What a line of the log may say of an error: its code, or else its kind. Never its text: that can hold anything, such as a value of a person. */
export const nameOfError = (error: unknown): string => {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' && /^\w{1,60}$/.test(code) ? code : error instanceof Error ? error.name : 'unknown'
}
