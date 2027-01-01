/** The way out of the Console. */
import { useEffect, useState } from 'react'
import { ApiError } from '../api/client.ts'
import { useConnection, useConsole } from '../state/console.tsx'
import { Lost } from '../state/lost.ts'
import { leaveEverywhere } from '../state/sign-out.ts'

export function useSignOut(): { signOut(): void; isLeaving: boolean; /** No answer came: perhaps the person is still signed in. */ lost: Lost | null } {
  const { client, address } = useConsole()
  const { signedOut } = useConnection()
  const [leaving, setLeaving] = useState<'no' | 'sends' | Lost>('no')
  const signOut = async (): Promise<void> => {
    setLeaving('sends')
    try {
      await client('sign_in.end')
    } catch (error) {
      // whoever leaves a computer to others has to know that they are still signed in. A no says that they were not
      if (!(error instanceof ApiError)) return setLeaving(new Lost())
    }
    leaveEverywhere(address.base)
  }
  const isOut = leaving instanceof Lost && signedOut
  useEffect(() => {
    if (isOut) leaveEverywhere(address.base)
  }, [isOut])
  return { signOut: () => void signOut(), isLeaving: leaving === 'sends', lost: leaving instanceof Lost ? leaving : null }
}
