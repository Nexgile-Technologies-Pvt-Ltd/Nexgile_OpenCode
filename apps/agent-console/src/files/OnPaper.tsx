/** The way from a part of a document to the picture of its page: a button below the text, and behind it the page with a frame around what the text says. */
import { useId, useState } from 'react'
import { withLateTexts } from '../i18n/index.ts'
import { OpenPage } from '../shell/OpenPage.tsx'
import { useTexts } from '../state/console.tsx'
import { Button } from '../ui/Button.tsx'
import type { PlaceOnPageProps } from './PlaceOnPage.tsx'

const PLACE = { path: 'files/place', load: async () => (await withLateTexts(import('./PlaceOnPage.tsx'), 'onPaper', 'paper')).PlaceOnPage }

/** `isOpenFirst`: somebody has come for this part, and sees its page at once. */
export function OnPaper({ isOpenFirst = false, ...place }: PlaceOnPageProps & { isOpenFirst?: boolean }) {
  const { t } = useTexts()
  const [isOpen, setOpen] = useState(isOpenFirst)
  const id = useId()
  return (
    <div className="mt-2">
      <Button aria-expanded={isOpen} aria-controls={isOpen ? id : undefined} onClick={() => setOpen(!isOpen)}>
        {t(isOpen ? 'onPaper.hide' : 'onPaper.show')}
      </Button>
      {isOpen && (
        <div id={id} className="mt-2">
          <OpenPage<PlaceOnPageProps> page={PLACE} {...place} />
        </div>
      )}
    </div>
  )
}
