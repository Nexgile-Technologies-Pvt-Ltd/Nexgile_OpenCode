/**
 * The files of the app that the page asked for ahead (`<link rel="modulepreload">`, which the build makes for all that a page needs) and
 * that did not arrive.
 *
 * Safari keeps such a failure: every `import()` of the file is answered with it, without a word to the server, and after a reload of the page
 * for some seconds still. A question of another kind for the same file makes it forget that. So `askAgain` reads each of them with `fetch`,
 * and what follows finds them in the browser's cache.
 */
export class LostFiles {
  private readonly files = new Set<string>()

  constructor(private readonly read: (file: string) => Promise<Pick<Response, 'status' | 'blob'>> = (file) => fetch(file)) {}

  /** For the page's `error` events, on their way down: those of a link do not go up. */
  readonly onError = ({ target }: { target: EventTarget | null }): void => {
    const link = target as Partial<HTMLLinkElement> | null
    if (link?.tagName === 'LINK' && link.rel === 'modulepreload' && link.href) this.files.add(link.href)
  }

  /** Whether one did not arrive the last time either. If none is and an import still fails, only the browser remembers the failure. */
  get areMissing(): boolean {
    return this.files.size > 0
  }

  /** Resolves when each was answered, whatever the answer; one that did not arrive now either is asked for the next time too. */
  async askAgain(): Promise<void> {
    await Promise.all([...this.files].map(async (file) => {
      try {
        const answer = await this.read(file)
        await answer.blob()
        // one that a release took away is not asked for again
        if (answer.status < 500) this.files.delete(file)
      } catch {
        // still no network: the import says so
      }
    }))
  }
}

export const lostFiles = new LostFiles()
if (typeof document !== 'undefined') document.addEventListener?.('error', lostFiles.onError, true)
