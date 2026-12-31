/**
 * In the card of a chat that waits (`SourceSignInCard` of the app): signing in right there, in a window of the source or with a key. The chat finds out by
 * itself, wherever they signed in; `onSignedIn` has it look at once.
 */
import { useState, type ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import type { HostSourceSignIns } from '@/host/types'
import { KeyDialog, OwnSignInButton, OwnSignInNotes } from './parts'
import { signInWithKey, sourceProblem, type SourcesClient } from './model'
import { useOwnSignIns, type OwnSignInSaid } from './use-own-sign-in'

export interface WorkspacePlace {
  client: SourcesClient
  orgId: string
  workspaceId: string
}

export function CardSignIn({ place: { client, orgId, workspaceId }, card, onSignedIn, children }: ComponentProps<HostSourceSignIns['SignIn']> & { place: WorkspacePlace }) {
  const { t } = useTranslation()
  const source = { orgId, id: card.source.id, name: card.source.name }
  const signIns = useOwnSignIns(client, (id) => { if (id === source.id) onSignedIn() })
  const [parts, setParts] = useState<readonly string[] | null>(null)
  const [asked, setAsked] = useState<OwnSignInSaid | null>(null)
  const said = asked ?? signIns.of(source.id)

  /** Which fields a key has, says the source's page. */
  async function openKey() {
    setAsked({ at: 'opening' })
    try {
      const { source: found } = await client.call('personSources.ofWorkspace', { params: { orgId, workspaceId, slug: card.source.slug } })
      const way = found?.mine?.id === source.id ? found.mine.signIn : null
      if (way?.by !== 'key') throw new Error('not a source with a key any more')
      setParts(way.parts)
      setAsked(null)
    } catch (error) {
      setAsked({ at: 'failed', problem: sourceProblem(error) })
    }
  }
  const signIn = () => {
    if (card.isKey) return void openKey()
    signIns.signIn(source)
  }

  return (
    <div className="mt-2.5 flex flex-col gap-2" data-card-sign-in="">
      {/* one height for the web app's button and the shared app's beside it */}
      <div className="flex flex-wrap gap-2 [&>button]:h-8">
        <OwnSignInButton state={card.isAgain ? 'ended' : 'none'} name={source.name} said={said} onSignIn={signIn} onSignOut={signIn} />
        {children}
      </div>
      <OwnSignInNotes said={said} onStartOver={signIn} />
      {said?.at === 'opening' && <p role="status" className="sr-only">{t('web.shell.loading')}</p>}
      {parts && (
        <KeyDialog
          name={source.name}
          parts={parts}
          onClose={() => setParts(null)}
          onKey={async (key) => {
            await signInWithKey(client, source, key)
            setParts(null)
            await signIns.signedIn(source)
          }}
        />
      )}
    </div>
  )
}
