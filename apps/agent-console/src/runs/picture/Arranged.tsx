/** Where everything stands on a picture is computed by a library that is as large as a whole page, so it is loaded beside the page (`OpenPage`), which stands there meanwhile. */
import { arrange } from '@nexgile/agent-picture'
import type { ReactNode } from 'react'

export interface ArrangedProps {
  children(arrangeIt: typeof arrange): ReactNode
}

export const Arranged = ({ children }: ArrangedProps): ReactNode => children(arrange)
