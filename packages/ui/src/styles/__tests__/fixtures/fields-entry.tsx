/** The fields that this package draws itself, each one as it stands when somebody can write in it (own-fields.browser.test.ts). */
import { useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { SheetGrid } from '../../../components/artifacts/sheet/SheetGrid'
import { UserMessageBubble } from '../../../components/chat/UserMessageBubble'
import { TurnReviewView } from '../../../components/overlay/TurnReviewView'
import { BrowserControls } from '../../../components/ui/BrowserControls'
import { FilterableSelectPopover } from '../../../components/ui/FilterableSelectPopover'
import { Island } from '../../../components/ui/Island'
import { IslandFollowUpContentView } from '../../../components/ui/IslandFollowUpContentView'
import { TooltipProvider } from '../../../components/tooltip'

function Choice() {
  const anchor = useRef<HTMLButtonElement>(null)
  return <>
    <button ref={anchor}>Label</button>
    <FilterableSelectPopover open onOpenChange={() => {}} anchorRef={anchor} items={['Late', 'Early']} getKey={(one) => one} getLabel={(one) => one} isSelected={() => false} onToggle={() => {}} />
  </>
}

function FollowUp() {
  const [value, setValue] = useState('')
  return <Island activeViewId="note"><IslandFollowUpContentView id="note" value={value} onValueChange={setValue} onCancel={() => {}} onSubmit={() => {}} /></Island>
}

const review = {
  files: [{
    filePath: 'late.ts', status: 'modified' as const, reviewable: true, baselineExisted: true, baselineContent: 'const days = 2\n', currentExists: true, currentContent: 'const days = 3\n',
    hunks: [{ id: 'one', oldStart: 0, oldLines: ['const days = 2'], newStart: 0, newLines: ['const days = 3'] }], additions: 1, deletions: 1,
  }],
  untrackedToolCallIds: [], pendingHunks: 1,
}

const nothing = () => {}
const look = new URLSearchParams(location.hash.slice(1))
const parts: Record<string, () => ReactNode> = {
  bar: () => <BrowserControls url="https://shop.test/late" canGoBack canGoForward onNavigate={nothing} themeColor={look.get('color')} />,
  choice: () => <Choice />,
  message: () => <UserMessageBubble content="Which parcels are late?" edit={{ onSubmit: async () => {} }} />,
  review: () => <TurnReviewView controls={{ review, error: null, onAction: nothing, onAskAboutHunk: nothing } as never} busy={false} onAction={nothing} diffStyle="unified" disableBackground={false} theme={look.get('theme') as 'light'} />,
  sheet: () => <SheetGrid label="Parcels" onChange={nothing} content={{ sheets: [{ name: 'Parcels', cells: { A1: { value: 'late' } } }] } as never} />,
  note: () => <FollowUp />,
}

createRoot(document.getElementById('root')!).render(<TooltipProvider>{parts[look.get('part')!]!()}</TooltipProvider>)
