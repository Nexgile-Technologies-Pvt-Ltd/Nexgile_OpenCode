/** Browser fixture of ../open-file.browser.test.ts: the file that is open, with a server that answers when the test says so. */
import { useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import type { KnowledgeFile } from '@nexgile/platform-client'
import { useShellSearch } from '../../../../shell/router'
import { useOpenFile, type OpenFileState } from '../../use-open-file'

export interface OpenFilePage {
  /** The files that were asked for and wait for an answer, in order. */
  asked: string[]
  /** Answers the first question about this file: with this name, or that it is not there. */
  answer(id: string, name: string | null): void
  /** What an action that began while this file was open does when it is done. */
  actionOf(id: string): Pick<OpenFileState, 'put' | 'reread'>
}

const page = window as unknown as OpenFilePage
const waiting: Array<{ id: string; resolve(name: string | null): void }> = []
page.asked = []
page.answer = (id, name) => {
  const at = waiting.findIndex((one) => one.id === id)
  waiting.splice(at, 1)[0]!.resolve(name)
  page.asked = waiting.map((one) => one.id)
}
const actions = new Map<string, Pick<OpenFileState, 'put' | 'reread'>>()
page.actionOf = (id) => actions.get(id)!

const fileCalled = (id: string, name: string) => ({ id, name, status: 'ready', readingReport: [] }) as unknown as KnowledgeFile

const client = {
  call: (_route: string, { params }: { params: { fileId: string } }) =>
    new Promise((resolve, reject) => {
      const { fileId } = params
      waiting.push({ id: fileId, resolve: (name) => (name === null ? reject(Object.assign(new Error('not found'), { code: 'not_found' })) : resolve({ file: fileCalled(fileId, name), versions: [] })) })
      page.asked = waiting.map((one) => one.id)
    }),
} as unknown as Parameters<typeof useOpenFile>[0]

function Fixture() {
  const id = new URLSearchParams(useShellSearch()).get('file')
  const { open, put, reread } = useOpenFile(client, 'org', 'project', id)
  useEffect(() => {
    // the first ones: an action keeps what it had when it began
    if (id !== null && !actions.has(id)) actions.set(id, { put, reread })
  }, [id, put, reread])
  return <output>{open === null ? 'none' : open.state === 'ready' ? open.detail.file.name : open.state === 'gone' ? `gone: ${open.name}` : open.state}</output>
}

createRoot(document.getElementById('root')!).render(<Fixture />)
