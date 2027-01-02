import { type ComponentType, useEffect, useState } from 'react'
import { withLateTexts } from '../i18n/index.ts'

type Props = { roles?: readonly string[] | null | undefined }
let loaded: ComponentType<Props> | null = null

/** As whom somebody is signed in, below what is not there for them (`shell/SignedInAs.tsx`). A start does not need it, and without it the sentence above still holds. */
export function AsWhom(props: Props) {
  const [Line, setLine] = useState(() => loaded)
  useEffect(() => {
    if (!Line) withLateTexts(import('../shell/SignedInAs.tsx'), 'otherRole').then(({ SignedInAs }) => setLine(() => (loaded = SignedInAs)), () => undefined)
  }, [])
  return Line && <Line {...props} />
}
