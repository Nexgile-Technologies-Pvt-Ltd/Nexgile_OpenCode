/** On a computer that several people use: so long after the last word, press or answer nobody is there any more. */
export const QUIET_MS = 5 * 60_000

/**
 * The secret by which the Runtime knows a visitor again: 32 bytes that the browser makes when the first message is sent, and not before. It is no
 * cookie, it belongs to one agent, and a browser keeps it for the website around the window alone, so nobody can follow somebody from one website to
 * another. Where a browser keeps nothing for such a page, it lives as long as the page does.
 *
 * `isShared`: several people use this computer, such as one in a shop. Then only the tab keeps it, and no longer than `QUIET_MS` after the last word.
 */
export class VisitorSecret {
  private inPage: string | null = null
  private readonly storage: () => Storage

  constructor(private readonly key: string, private readonly isShared = false) {
    this.storage = () => (isShared ? sessionStorage : localStorage)
    // somebody has left this computer, and the page was loaded anew since
    if (isShared && this.quietFor() >= QUIET_MS) this.forget()
  }

  get(): string | null {
    return this.kept(() => this.storage().getItem(this.key)) ?? this.inPage
  }

  /** Somebody is here. */
  used(): void {
    if (this.isShared && this.get() !== null) this.kept(() => this.storage().setItem(`${this.key} used`, String(Date.now())))
  }
  private quietFor(): number {
    const at = this.kept(() => this.storage().getItem(`${this.key} used`))
    return at === null ? 0 : Date.now() - Number(at)
  }

  /** The one that is there, else a new one. */
  make(): string {
    const before = this.get()
    if (before !== null) return before
    const made = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
    this.inPage = made
    this.kept(() => this.storage().setItem(this.key, made))
    this.used()
    return made
  }

  forget(): void {
    this.inPage = null
    for (const what of ['', ' talk', ' used']) this.kept(() => this.storage().removeItem(this.key + what))
  }

  /** Another window of the same agent has begun a talk or deleted everything. */
  onChange(heard: () => void): void {
    window.addEventListener('storage', ({ key }) => {
      if (key === this.key || key === `${this.key} talk`) heard()
    })
  }
  /** Tells the other windows that something was said. */
  tell(): void {
    this.kept(() => this.storage().setItem(`${this.key} talk`, String(Date.now())))
  }

  /** A browser that refuses cookies throws here. */
  private kept<T>(deed: () => T): T | null {
    try {
      return deed()
    } catch {
      return null
    }
  }
}
