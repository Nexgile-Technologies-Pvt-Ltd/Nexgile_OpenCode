/** Browser fixture of ../new-build.browser.test.ts: boxes that the app filled, as a page of settings or a document does. */
import { createRoot } from 'react-dom/client'
import { hasWordsToLose } from '../../new-build'

function Boxes() {
  return (
    <>
      <textarea id="stored" aria-label="Stored" defaultValue="What the project says." />
      <div id="text" contentEditable suppressContentEditableWarning>A document</div>
      <input id="search" aria-label="Search" />
      <label><input id="choice" type="checkbox" /> Choice</label>
    </>
  )
}
createRoot(document.getElementById('root')!).render(<Boxes />)
Object.assign(window, { hasWordsToLose })
