/**
 * A stand-in for TipTap's editor and ProseMirror's view, enough for the Suggesting plugins without a DOM: plugin
 * registration reconfigures the state, dispatch goes through the view's `dispatchTransaction` prop. The views of the
 * plugins that were registered are told about each change, also at once while they are registered (in the page another
 * plugin changes the text at that moment).
 */
import { EditorState, Plugin, PluginKey, type PluginView, type Transaction } from '@tiptap/pm/state'

export interface FakeView {
  state: EditorState
  composing: boolean
  hasFocus(): boolean
  readonly props: Record<string, unknown> & { dispatchTransaction?: (tr: Transaction) => void }
  setProps(p: Record<string, unknown>): void
  updateState(s: EditorState): void
  dispatch(tr: Transaction): void
}

export function fakeEditor(initial: EditorState) {
  const dispatched: Transaction[] = []
  let props: Record<string, unknown> = {}
  let views: PluginView[] = []
  const view: FakeView = {
    state: initial,
    composing: false,
    hasFocus: () => false,
    get props() {
      return props
    },
    setProps(p) {
      props = { ...props, ...p }
    },
    updateState(s) {
      this.state = s
    },
    dispatch(tr) {
      ;(props.dispatchTransaction as (tr: Transaction) => void).call(view, tr)
    },
  }
  view.setProps({
    dispatchTransaction(tr: Transaction) {
      dispatched.push(tr)
      const before = view.state
      view.state = view.state.apply(tr)
      for (const v of views) v.update?.(view as never, before)
    },
  })
  const editor = {
    view: view as never,
    isDestroyed: false,
    registerPlugin(plugin: Plugin, handle?: (p: Plugin, list: Plugin[]) => Plugin[]) {
      const list = [...view.state.plugins]
      const before = view.state
      view.state = view.state.reconfigure({ plugins: handle ? handle(plugin, list) : [...list, plugin] })
      if (plugin.spec.view) views.push(plugin.spec.view(view as never))
      for (const v of views) v.update?.(view as never, before)
      return view.state
    },
    unregisterPlugin(key: string | PluginKey) {
      views = []
      const name = typeof key === 'string' ? `${key}$` : (key as unknown as { key: string }).key
      view.state = view.state.reconfigure({ plugins: view.state.plugins.filter((p) => !(p as unknown as { key: string }).key.startsWith(name)) })
      return view.state
    },
  }
  return { editor, view, dispatched, plugins: () => view.state.plugins }
}

/** Timers run by hand. */
export function fakeTimers() {
  let next = 1
  const pending = new Map<number, { fn: () => void; ms: number }>()
  return {
    setTimer: (fn: () => void, ms: number) => {
      const id = next++
      pending.set(id, { fn, ms })
      return id
    },
    clearTimer: (h: unknown) => void pending.delete(h as number),
    pending: () => [...pending.values()].map((p) => p.ms),
    /** Runs the timers waiting now (not the ones they start); with `ms` those that wait so long. */
    run(ms?: number) {
      const now = [...pending.entries()].filter(([, p]) => ms === undefined || p.ms === ms)
      for (const [id] of now) pending.delete(id)
      for (const [, p] of now) p.fn()
    },
  }
}

/** Lets the promises settled so far run their callbacks. */
export const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
