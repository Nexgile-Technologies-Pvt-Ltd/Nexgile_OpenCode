/** Buttons that go, move and come when one of them is pressed, for `second-click.browser.test.ts`. */
import { watchSecondClick } from '@nexgile/ui/second-click'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

const heard: string[] = []
Object.assign(window, { heard })
const ROW = { display: 'block', width: 300, height: 40, margin: 0 } as const

function Button({ name, says = name, label, takesFocus = false, onPress }: { name: string; says?: string; label?: string; takesFocus?: boolean; onPress?: () => void }) {
  return <button type="button" ref={(it) => { if (takesFocus) it?.focus() }} aria-label={label} style={ROW} onClick={() => { heard.push(says); onPress?.() }}>{name}</button>
}

function Page() {
  const [isUndo, setUndo] = useState(true)
  const [step, setStep] = useState(1)
  const [dialog, setDialog] = useState<'open' | 'closed'>('closed')
  const [isField, setField] = useState(false)
  const [isNote, setNote] = useState(true)
  const [back, setBack] = useState(9)
  const [isBanner, setBanner] = useState(true)
  const [isPage, setPage] = useState(false)
  const [suggestions, setSuggestions] = useState(['first', 'second'])
  useEffect(() => watchSecondClick(), [])
  return (
    <>
      <div id="undo">{isUndo && <Button name="Undo" onPress={() => setUndo(false)} />}<Button name="New item" /></div>
      <div id="next"><Button key={step} name="Next" onPress={() => setStep(step + 1)} /></div>
      <div id="accept">{suggestions.map((name) => <Button key={name} name="Accept" says={name} onPress={() => setSuggestions((all) => all.filter((one) => one !== name))} />)}</div>
      <div id="count"><Button name="More" /></div>
      <div id="field">{isField ? <input aria-label="Title" style={ROW} /> : <Button name="Rename" onPress={() => setField(true)} />}</div>
      <div id="delete" style={{ position: 'relative' }}>
        <Button name="Delete" onPress={() => setDialog('open')} />
        {dialog === 'open' && (
          <div role="alertdialog" aria-label="Delete?" style={{ position: 'absolute', inset: 0 }}>
            <Button name="Delete" takesFocus onPress={() => { heard.push('deleted'); setDialog('closed') }} />
          </div>
        )}
      </div>
      <div id="note"><Button name={isNote ? 'Close the note' : 'Open it again'} onPress={() => setNote(!isNote)} /></div>
      <div id="arrow"><Button name="↶" label={`Back to step ${back}`} onPress={() => setBack(back - 1)} /></div>
      <div id="row">
        {isBanner && <Button name="Close" onPress={() => setBanner(false)} />}
        <div style={ROW} onClick={() => heard.push('a row')}>A row with words</div>
      </div>
      <div id="page">{isPage ? <div contentEditable suppressContentEditableWarning style={ROW} /> : <Button name="Write" onPress={() => setPage(true)} />}</div>
      <p id="words">Two words</p>
    </>
  )
}
createRoot(document.getElementById('root')!).render(<Page />)
