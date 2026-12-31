/**
 * DPH-5: the places in the text where an open question stands under its requirement. The editor makes them (`finding-marks.ts`), and the page
 * draws each question into its place (`OpenQuestions.tsx`), so that a press, a form and the focus outlive every change of the text around them.
 */
import type { CommentStore } from './store'

export interface QuestionHosts {
  subscribe(listener: () => void): () => void
  /** The places by the thread of the question; another object after each change. */
  snapshot(): ReadonlyMap<string, HTMLElement>
  /** The place of a question that the text has now. */
  show(id: string, host: HTMLElement): void
  /** Takes a place away, unless the question stands in another one meanwhile. */
  hide(id: string, host: HTMLElement): void
}

const NONE: ReadonlyMap<string, HTMLElement> = new Map()

export function createQuestionHosts(): QuestionHosts {
  const listeners = new Set<() => void>()
  let hosts = NONE
  let isTold = true
  // the editor makes and takes away places while it draws: the page is told once it is through
  const change = (next: ReadonlyMap<string, HTMLElement>) => {
    hosts = next
    if (!isTold) return
    isTold = false
    queueMicrotask(() => {
      isTold = true
      for (const listener of [...listeners]) listener()
    })
  }
  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    snapshot: () => hosts,
    show: (id, host) => change(new Map(hosts).set(id, host)),
    hide(id, host) {
      if (hosts.get(id) !== host) return
      const next = new Map(hosts)
      next.delete(id)
      change(next)
    },
  }
}

const ofStore = new WeakMap<CommentStore, QuestionHosts>()

/** Those of a document's page. */
export function questionHostsOf(store: CommentStore): QuestionHosts {
  let hosts = ofStore.get(store)
  if (!hosts) ofStore.set(store, (hosts = createQuestionHosts()))
  return hosts
}
