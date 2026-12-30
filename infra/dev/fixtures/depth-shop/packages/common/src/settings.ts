/** Settings come from the environment (compose.yaml). A service that misses one does not start. */
export function setting(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is not set`)
  return value
}

export function numberSetting(name: string, otherwise: number): number {
  const value = process.env[name]
  if (value === undefined || value === '') return otherwise
  const number = Number(value)
  if (!Number.isFinite(number) || number < 0) throw new Error(`${name} is not a number: ${value}`)
  return number
}
