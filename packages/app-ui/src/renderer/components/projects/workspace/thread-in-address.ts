/**
 * The thread that an address of a project asks for: `?route=projects/project/<project>&thread=<thread>`, as the links of the web app
 * and of its emails have it. The project opens it beside its chat, once, and the address goes on without it: a reload or Back must not
 * open again what the person has closed. The chat itself opens at its end, where a question that waits further up is out of sight.
 * With `&show=changes` the thread opens at "Review changes", as the button of that name in a chat program (DOR-5) asks.
 */
import { useSyncExternalStore } from 'react'
import { peekAppHost } from '@/host'

const PARAM = 'thread'
const SHOW = 'show'

const threadOfAddress = (search: string): string | null => new URLSearchParams(search).get(PARAM) || null

export const asksForChanges = (search: string): boolean => new URLSearchParams(search).get(SHOW) === 'changes'

export function addressWithoutThread(href: string): string {
  const url = new URL(href)
  url.searchParams.delete(PARAM)
  url.searchParams.delete(SHOW)
  return url.toString()
}

const onHistory = (onChange: () => void): (() => void) => {
  window.addEventListener('popstate', onChange)
  return () => window.removeEventListener('popstate', onChange)
}

/** Null too while another product of the web app is shown over this one: the address is its own then, and Specs has comment threads in it. */
export function useThreadOfAddress(): string | null {
  const visibility = peekAppHost()?.workspaceMenu?.visibility
  const read = () => (visibility && !visibility.isActive() ? null : threadOfAddress(window.location.search))
  return useSyncExternalStore(visibility?.subscribe ?? onHistory, read, () => null)
}
