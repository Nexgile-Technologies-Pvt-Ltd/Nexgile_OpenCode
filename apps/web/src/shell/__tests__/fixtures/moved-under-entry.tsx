/**
 * A page that changes by itself, for `moved-under.browser.test.ts`: `change(part)` does to a part what a server or a colleague would do. Its time goes on only with
 * `pass(ms)`, so that a busy machine is never too late for a third of a second.
 */
import { watchMovedUnder } from '@nexgile/ui/moved-under'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

const heard: string[] = []
let time = 0
performance.now = () => time
const ROW = { display: 'block', width: 300, height: 40, margin: 0 } as const
// Playwright says that a program drives the browser, and then nothing is watched
if (!location.search.includes('program')) Object.defineProperty(navigator, 'webdriver', { get: () => false })

function Button({ name, says = name, takesFocus = false, isPicture = false, onPress }: { name: string; says?: string; takesFocus?: boolean; isPicture?: boolean; onPress?: () => void }) {
  return <button type="button" ref={(it) => { if (takesFocus) it?.focus() }} style={ROW} onClick={() => { heard.push(says); onPress?.() }} {...(isPicture && { 'aria-label': name })}>{isPicture ? <svg width="20" height="20" /> : name}</button>
}

function Page() {
  const [changed, setChanged] = useState<ReadonlySet<string>>(new Set())
  const [sent, setSent] = useState<string | null>(null)
  const [isMenu, setMenu] = useState(false)
  const [isOver, setOver] = useState(false)
  const [step, setStep] = useState(1)
  const change = (part: string) => part === 'unseen' ? void document.styleSheets[0]!.insertRule('#unseen { padding-top: 40px }') : setChanged((all) => new Set([...all, part]))
  useEffect(() => {
    Object.assign(window, { heard, change, pass: (ms: number) => void (time += ms) })
    return watchMovedUnder()
  }, [])
  const is = (part: string) => changed.has(part)
  return (
    <>
      <div id="comes" style={{ height: 90 }}>{is('comes') && <Button name="Right: a new one" />}<Button name="Right: the first" /></div>
      <div id="goes" style={{ height: 90 }}>{!is('goes') && <Button name="Take mine" />}<Button name="Take theirs" /></div>
      <div id="turns"><Button name={is('turns') ? 'Go on' : 'Pause'} /></div>
      <div id="counts"><Button name={`Stop (${is('counts') ? 11 : 12} s)`} says="Stop" /></div>
      <div id="rings"><Button name={`Waits for you${is('rings') ? ' (3)' : ''}`} says="Waits" /></div>
      <div id="tab"><Button name={`Comments${is('tab') ? '1. 1 open comment' : ''}`} says="Comments" /></div>
      <div id="adds"><Button name={`Stop${is('adds') ? ' all 3 runs' : ''}`} says="Stop all" /></div>
      <div id="picture"><Button name={is('picture') ? 'Go on' : 'Be quiet'} isPicture /></div>
      <div id="arrow"><Button name={`To chapter ${'xy'.repeat(step)}`} says={`arrow ${step}`} isPicture onPress={() => setStep((now) => now + 1)} /></div>
      <style>{'#unseen { box-sizing: border-box }'}</style>
      <div id="unseen" style={{ height: 80 }}><Button name="Stays" /><Button name="Comes down" /></div>
      <div id="choices"><select aria-label="Limit" style={ROW}>{is('choices') && <option>10 US dollars</option>}</select></div>
      <div id="anew"><Button key={String(is('anew'))} name="Save" /></div>
      <div id="empty" style={{ height: 40 }}>{is('empty') && <Button name="Open" />}</div>
      <div id="a-little" style={{ height: 60, paddingTop: is('a-little') ? 15 : 0 }}><Button name="Keep" /></div>
      <div id="late" style={{ height: 130 }}>
        {['one', 'two', 'three'].filter((name) => !is('late') || name !== sent).map((name) => <Button key={name} name={`Right: ${name}`} onPress={() => setSent(name)} />)}
      </div>
      <div id="menu" style={{ position: 'relative', height: 90 }}>
        <Button name="More" onPress={() => setMenu(true)} />
        <Button name="Delete all" />
        {isMenu && <div role="menu" style={{ position: 'absolute', top: 40, left: 0, background: 'white' }}><div role="menuitem" style={ROW} onClick={() => heard.push('Copy')}>Copy</div></div>}
      </div>
      <div id="asks" style={{ position: 'relative' }}>
        <Button name="Approve" />
        {is('asks') && <div role="alertdialog" aria-label="Sign in again" style={{ position: 'absolute', inset: 0 }}><Button name="Leave without saving" takesFocus /></div>}
      </div>
      <div id="line" style={{ position: 'relative' }} onMouseEnter={() => setOver(true)}>
        <Button name="Case 4711" />
        {isOver && <span style={{ position: 'absolute', top: 0, left: 0, background: 'white' }}><Button name="Rename" /></span>}
      </div>
      <div id="steps">{step === 1 ? <Button key={1} name="Begin" onPress={() => setStep(2)} /> : <Button key={2} name="Go to step 3" />}</div>
      <div id="moves" style={{ height: 80, paddingTop: is('moves') ? 40 : 0 }}><Button name="Mark" /></div>
      <div id="field" style={{ height: 40 }}>{is('field') ? <input aria-label="Name" style={ROW} /> : <Button name="Somebody" />}</div>
      <div id="closes" style={{ position: 'relative' }}>
        <Button name="Publish" />
        {!is('closes') && <div role="dialog" aria-label="News" style={{ position: 'absolute', inset: 0 }}><Button name="Read later" /></div>}
      </div>
      <div id="writes"><input aria-label="Title" style={ROW} /></div>
      <div id="long" style={{ height: 40, overflow: 'auto' }}>{['a', 'b', 'c', 'd'].map((name) => <Button key={name} name={name} />)}</div>
    </>
  )
}
createRoot(document.getElementById('root')!).render(<Page />)
