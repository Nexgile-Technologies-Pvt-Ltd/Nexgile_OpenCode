/** A dialog with a warning that is read after it opened, a choice that shows more fields, and a button at its foot. */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { SettingsDialog } from '../../components/SettingsDialog'

export interface DialogPlacePage {
  /** What came of the question: a warning of so many pixels, nothing, or a failure that says nothing. */
  answer(height: number | null): void
  /** Another one in its place, which still asks. `isSteady`: as high from the start as it will be. */
  openAgain(isSteady?: boolean): void
}

function Dialog({ isSteady }: { isSteady: boolean }) {
  const [height, setHeight] = useState<number | null>()
  const [hasMore, setMore] = useState(false)
  Object.assign(window, { answer: setHeight } satisfies Partial<DialogPlacePage>)
  return (
    <SettingsDialog title="Approve the design" scrollBody={isSteady} steady={isSteady} onClose={() => undefined} actions={<button type="button" id="approve">Approve</button>}>
      <p id="about">Revision 4</p>
      <p><label><input type="checkbox" id="more" checked={hasMore} onChange={() => setMore(!hasMore)} />In another step</label></p>
      {hasMore && <div style={{ height: 120 }}>Which step</div>}
      {height === undefined ? <div data-answer-waits="" /> : height !== null && <p id="warning" style={{ height }}>It contradicts another one.</p>}
      <p><textarea id="note" aria-label="Note" /></p>
    </SettingsDialog>
  )
}

function Page() {
  const [{ turn, isSteady }, setOpen] = useState({ turn: 0, isSteady: false })
  Object.assign(window, { openAgain: (steady = false) => setOpen({ turn: turn + 1, isSteady: steady }) } satisfies Partial<DialogPlacePage>)
  return <Dialog key={turn} isSteady={isSteady} />
}

createRoot(document.getElementById('root')!).render(<Page />)
