/** Browser fixture of ../publish.browser.test.ts: the window that publishes what somebody kept for themselves, and the place they keep it in. */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import { PlatformApiError, type FeatureTree, type KnowledgeFile, type KnowledgeFolder } from '@nexgile/platform-client'
import { PublishDialog } from '../../PublishDialog'
import { useOwnPlace } from '../../use-own-place'

export interface PublishPage {
  /** What was asked for, in order. */
  did: unknown[]
  /** What the next questions are refused with, one after the other. */
  refuse: { status: number; code: string; details?: object }[]
  area: string | null
  /** From now on nothing is answered, until `letGo`. */
  hold(): void
  letGo(): void
}

const page = window as unknown as PublishPage
page.did = []
page.refuse = []
page.area = null
let held = Promise.resolve()
page.hold = () => {
  held = new Promise((resolve) => {
    page.letGo = resolve
  })
}

setupI18n([initReactI18next])

const folder = (id: string, name: string, parentId: string | null) => ({ id, name, parentId, fileCount: 0, folderCount: 0 }) as KnowledgeFolder
const folders = [folder('f1', 'Research', null), folder('f2', 'Interviews', 'f1'), folder('f3', 'Third', 'f2'), folder('f4', 'Fourth', 'f3'), folder('f5', 'Fifth', 'f4'), folder('f6', 'Prices', null)]
const requirement = (id: string, title: string, parentId: string | null, level: number) => ({ id, name: id, title, parentId, level }) as FeatureTree['items'][number]
const requirements = [requirement('r1', 'Basket', null, 1), requirement('r2', 'Basket merge', 'r1', 2), requirement('r3', 'Rounding', 'r2', 3), requirement('r4', 'Cents', 'r3', 4), requirement('r5', 'Half a cent', 'r4', 5), requirement('r6', 'Payment', null, 1)]

const did = async <T,>(what: unknown, answer: T): Promise<T> => {
  page.did.push(what)
  await held
  const refuse = page.refuse.shift()
  if (refuse) throw new PlatformApiError({ message: 'refused', requestId: 'r', ...refuse } as never)
  return answer
}
const files: Record<string, Pick<KnowledgeFile, 'id' | 'name' | 'kind'>> = { page: { id: 'p1', name: 'Ideas for payment', kind: 'note' }, 'page with pages': { id: 'p1', name: 'Ideas for payment', kind: 'note' }, file: { id: 'p2', name: 'Numbers.xlsx', kind: 'file' } }

const client = {
  call: (route: string, { params }: { params: object }) => {
    if (route === 'specs.knowledge.private.open') return did([route, params], { area: { id: (page.area = 'area-1') } })
    return did([route, params], { area: page.area === null ? null : { id: page.area }, mayHave: true })
  },
} as never

function OwnPlace({ projectId, isOn }: { projectId: string; isOn: boolean }) {
  const own = useOwnPlace(client, 'org', projectId, isOn)
  return (
    <>
      <output data-own="">{`${own.mayHave ? 'may' : 'may not'} ${own.id ?? 'none'}`}</output>
      <button type="button" onClick={() => void own.make().catch(() => undefined)}>Make it</button>
      <button type="button" onClick={() => own.found('area-2')}>Found it</button>
    </>
  )
}

const findRequirements = () => did(['requirements'], { items: requirements })

function Fixture() {
  const [open, setOpen] = useState<string | null>(null)
  const [place, setPlace] = useState<{ projectId: string; isOn: boolean } | null>(null)
  const close = () => setOpen(null)
  return (
    <>
      {Object.keys(files).map((name) => <button key={name} type="button" onClick={() => setOpen(name)}>{`Open ${name}`}</button>)}
      <button type="button" onClick={() => setPlace({ projectId: 'shop', isOn: true })}>Shop</button>
      <button type="button" onClick={() => setPlace({ projectId: 'desk', isOn: true })}>Desk</button>
      <button type="button" onClick={() => setPlace({ projectId: 'part', isOn: false })}>Part</button>
      <output>{open ?? 'closed'}</output>
      {place && <OwnPlace {...place} />}
      {open && <PublishDialog file={files[open]!} hasBelow={open === 'page with pages'} folders={folders} findRequirements={files[open]!.kind === 'note' ? findRequirements : null} publish={(body) => did(['publish', body], undefined)} onClose={close} />}
    </>
  )
}

createRoot(document.getElementById('root')!).render(<Fixture />)
