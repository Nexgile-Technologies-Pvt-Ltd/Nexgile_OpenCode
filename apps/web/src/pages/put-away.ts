/** Cards of the Home that a person put away in this browser: what each said then, so that it comes back when that changes. */
const KEY = 'nexgile.'

export function readPutAway(card: string, id: string): string | null {
  try {
    return localStorage.getItem(`${KEY}${card}.hidden.${id}`)
  } catch {
    return null
  }
}
export function putAway(card: string, id: string, said: string): void {
  try {
    localStorage.setItem(`${KEY}${card}.hidden.${id}`, said)
  } catch {
    // it is shown again next time
  }
}
