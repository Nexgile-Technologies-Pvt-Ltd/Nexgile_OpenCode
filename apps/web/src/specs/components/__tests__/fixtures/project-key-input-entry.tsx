/** The field of a project's key in a real browser, as the page of a new project uses it. */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { keyAfterKeyInput } from '../../../key-suggest'
import { ProjectKeyInput } from '../../ProjectKeyInput'

function Page() {
  const [{ value }, setKey] = useState({ value: '', edited: false })
  const [told, setTold] = useState<readonly string[]>([])
  return (
    <>
      <ProjectKeyInput aria-label="Key" value={value} onKey={(key) => { setKey(keyAfterKeyInput(key)); setTold((all) => [...all, key]) }} />
      <output>{told.join(' ')}</output>
    </>
  )
}

createRoot(document.getElementById('root')!).render(<Page />)
