/**
 * Browser fixture of ../typing.browser.test.ts: the page of a template on a busy machine. What somebody typed comes back to the page as its
 * Markdown only a moment later (`LATE_MS`), when they have typed on already. Two buttons put another text there from outside.
 */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import { TemplatePage } from '../../TemplatePage'

setupI18n([initReactI18next])

const LATE_MS = 60
const STORED = '# {{title}}\n\nMine.\n'

function Page() {
  const [text, setText] = useState(STORED)
  return (
    <>
      <TemplatePage markdown={text} onChange={(next) => { setTimeout(() => setText(next), LATE_MS) }} label="Template" />
      <button type="button" data-discard="" onClick={() => setText(STORED)}>Discard</button>
      <button type="button" data-theirs="" onClick={() => setText('# {{title}}\n\nTheirs.\n')}>Theirs</button>
      <output data-text="">{text}</output>
    </>
  )
}

createRoot(document.getElementById('root')!).render(<Page />)
