/**
 * On the page of a place that signs in with a secret, such as a connection: which secret of the area it uses, or how it can use one. Its own becomes one with a
 * name, and nobody types it again (docs/agents/named-secrets.md).
 */
import { type ReactNode, useRef, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { type AreaOfMe, isHere, maySee } from '../../pages/index.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { secretsPath } from '../address.ts'
import { aboutOf, EMPTY, nameOfDraft } from '../draft.ts'
import { AboutFields } from './AboutFields.tsx'
import { Refused } from './Refused.tsx'
import { useAbout } from './use-about.ts'

export interface SharedSecretProps {
  area: AreaOfMe
  /** As the secrets of the area call it: `connections.shop`, and `channels.slack#botToken` for one of several. */
  place: string
  /** What people call the place, or which of its secrets it is: the first proposal for a name, and what tells two such lines on a page apart. */
  title: string
  /** The secret of the area that it uses. Null: it has its own, or none yet. */
  named: string | null
  /** The Runtime keeps one of its own. */
  hasOwn: boolean
  /** The page can change it here at all: the settings file does not say it. */
  mayChange: boolean
  at: number | null
  refresh(): void
  /** Asks for a secret of its own again. Null: the page has no form for that now. */
  own?: (() => void) | null
  /** Beside the buttons: another way to one of its own. */
  children?: ReactNode
}

export function SharedSecret({ area, named, mayChange, own = null, children, ...rest }: SharedSecretProps) {
  const { t } = useTexts()
  // the settings file can say it also where the area has no page for its secrets
  if (!isHere({ feature: 'connections' }, area)) return named && <p className="text-label wrap-anywhere">{t('secrets.here')} {visible(named)}</p>
  const may = mayChange && isHere({ feature: 'settings' }, area) && maySee({ needs: 'secrets.use' }, area.roles)
  if (named === null && !may) return null
  return (
    <div className="space-y-2 text-label">
      {named !== null && (
        <p className="wrap-anywhere">
          {t('secrets.here')}{' '}
          <Link to={secretsPath(area.id, named)} className="font-medium underline underline-offset-2">
            {visible(named)}
          </Link>
          {'. '}
          {t('secrets.here.more')}
        </p>
      )}
      {may && (
        <div className="flex flex-wrap gap-2">
          {named === null && rest.hasOwn && <MoveSecret {...rest} area={area.id} />}
          <UseSecret {...rest} area={area.id} named={named} />
          {named !== null && own && (
            <Button aria-label={`${t('secrets.own')}: ${visible(rest.title)}`} onClick={own}>
              {t('secrets.own')}
            </Button>
          )}
          {children}
        </div>
      )}
    </div>
  )
}

/** The system of the place is asked before it uses another one. */
const ASKS_MS = 60_000
type PartProps = Pick<SharedSecretProps, 'place' | 'title' | 'at' | 'refresh'> & { area: string }

/** Its own one gets a name, and stays what it is. */
function MoveSecret({ area, place, title, at, refresh }: PartProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [isOpen, setOpen] = useState(false)
  const about = useAbout(area, { ...EMPTY, title }, { isNew: true, isOpen })
  const done = useRef<Answer<'secrets.move'> | null>(null)
  return (
    <ReasonDialog
      label={t('secrets.move')}
      named={`${t('secrets.move')}: ${visible(title)}`}
      confirmLook="main"
      title={t('secrets.move.title', { name: visible(title) })}
      confirm={t('secrets.new.now')}
      reasonLabel={t('changes.reason')}
      isForm
      onOpen={() => {
        setOpen(true)
        done.current = null
        about.begin({ ...EMPTY, title })
      }}
      onClose={() => setOpen(false)}
      isReady={() => about.isReady()}
      send={(reason) => about.sending(async () => void (done.current = await client('secrets.move', { params: { area }, body: { from: place, name: nameOfDraft(about.draft), ...aboutOf(about.draft), place: 'stored', reason } })))}
      failed={(failure) => <Refused failure={failure} />}
      refresh={refresh}
      at={at}
      // the page shows the name of the secret then, and this button is gone
      goesAway
      said={() => t(done.current?.proposal ? 'secrets.said.moved.waits' : 'secrets.said.moved')}
      onDone={refresh}
    >
      <p className="text-label">{t('secrets.move.more')}</p>
      <AboutFields draft={about.draft} change={about.change} wrong={about.wrong} choices={about.choices} isNew hasPlace={false} />
    </ReasonDialog>
  )
}

/** It signs in with one that the area has already, and its own is forgotten. */
function UseSecret({ area, place, title, hasOwn, named, at, refresh }: PartProps & Pick<SharedSecretProps, 'hasOwn' | 'named'>) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [isOpen, setOpen] = useState(false)
  const { data: choices } = useAnswer('secrets.choices', { params: { area } }, { waits: !isOpen })
  const [chosen, setChosen] = useState('')
  const [isMissing, setMissing] = useState(false)
  const done = useRef<Answer<'secrets.use'> | null>(null)
  const box = useRef<HTMLSelectElement>(null)
  const others = choices?.secrets.filter(({ name }) => name !== named)
  return (
    <ReasonDialog
      label={t(named === null ? 'secrets.use' : 'secrets.use.other')}
      named={`${t(named === null ? 'secrets.use' : 'secrets.use.other')}: ${visible(title)}`}
      confirmLook="main"
      title={t('secrets.use.title', { name: visible(title) })}
      confirm={t('secrets.use.now')}
      reasonLabel={t('changes.reason')}
      isForm
      onOpen={() => {
        setOpen(true)
        setChosen('')
        setMissing(false)
        done.current = null
      }}
      onClose={() => setOpen(false)}
      isReady={() => {
        setMissing(chosen === '')
        if (chosen === '') box.current?.focus()
        return chosen !== ''
      }}
      send={async (reason) => void (done.current = await client('secrets.use', { params: { area, secret: chosen }, body: { place, reason } }, { timeoutMs: ASKS_MS }))}
      failed={(failure) => <Refused failure={failure} />}
      refresh={refresh}
      at={at}
      hasArrived={() => chosen !== '' && named === chosen}
      said={() => t(done.current?.proposal ? 'changes.said.waits' : 'secrets.said.used')}
      onDone={refresh}
    >
      <p className="text-label">{t(hasOwn && named === null ? 'secrets.use.more.own' : 'secrets.use.more')}</p>
      {others?.length === 0 ? (
        <Notice title={t('secrets.list.none')}>
          <Link to={secretsPath(area)} className="underline underline-offset-2">
            {t('secrets.use.make')}
          </Link>
        </Notice>
      ) : (
        <Field field="secret" label={t('secrets.use.which')} error={isMissing ? t('secrets.use.choose') : null}>
          {(given) => (
            <select
              {...given}
              ref={box}
              value={chosen}
              onChange={(event) => {
                setChosen(event.target.value)
                setMissing(false)
              }}
            >
              <option value="">{t('secrets.use.choose')}</option>
              {others?.map(({ name, title: called, hasValue }) => (
                <option key={name} value={name} disabled={!hasValue}>
                  {visible(called ?? name)}
                  {hasValue ? '' : ` (${t('secrets.value.missing')})`}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
    </ReasonDialog>
  )
}
