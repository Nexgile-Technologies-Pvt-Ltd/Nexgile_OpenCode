/** Browser fixture of ../typing-place.browser.test.ts: a page with agents at work above the box for a question, and much below it. */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { installTypingPlace } from '../../typing-place'

function Page() {
  const [agents, setAgents] = useState(0)
  const [lines, setLines] = useState(3)
  const [below, setBelow] = useState(1200)
  const [isOwn, setOwn] = useState(false)
  Object.assign(window, { setAgents, setLines, setBelow, setOwn })
  return (
    <main style={{ height: 500, overflowY: 'auto', overflowAnchor: isOwn ? 'none' : undefined }}>
      <div>
        <h1 style={{ height: 40, margin: 0 }}>Shop</h1>
        {agents > 0 && <section style={{ height: agents }}>Agents at work</section>}
        <textarea id="question" rows={lines} style={{ display: 'block' }} />
        <input id="all" type="checkbox" />
        <div id="text" contentEditable suppressContentEditableWarning>The text of a document</div>
        <div style={{ height: below }}>What happened</div>
      </div>
    </main>
  )
}
document.body.style.margin = '0'
createRoot(document.getElementById('root')!).render(<Page />)
Object.assign(window, { stop: installTypingPlace() })
