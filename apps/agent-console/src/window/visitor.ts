/**
 * The secret by which the Runtime knows a visitor again: 32 bytes that the browser makes when the first message is sent, and not before. It is no
 * cookie, it belongs to one agent, and a browser keeps it for the website around the window alone, so nobody can follow somebody from one website to
 * another. Where a browser keeps nothing for such a page, it lives as long as the page does.
 */
export class VisitorSecret {
  private inPage: string | null = null

  constructor(private readonly key: string) {}

  get(): string | null {
    return this.kept(() => localStorage.getItem(this.key)) ?? this.inPage
  }

  /** The one that is there, else a new one. */
  make(): string {
    const before = this.get()
    if (before !== null) return before
    const made = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
    this.inPage = made
    this.kept(() => localStorage.setItem(this.key, made))
    return made
  }

  forget(): void {
    this.inPage = null
    this.kept(() => {
      localStorage.removeItem(this.key)
      localStorage.removeItem(`${this.key} talk`)
    })
  }

  /** Another window of the same agent has begun a talk or deleted everything. */
  onChange(heard: () => void): void {
    window.addEventListener('storage', ({ key }) => {
      if (key === this.key || key === `${this.key} talk`) heard()
    })
  }
  /** Tells the other windows that something was said. */
  tell(): void {
    this.kept(() => localStorage.setItem(`${this.key} talk`, String(Date.now())))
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
