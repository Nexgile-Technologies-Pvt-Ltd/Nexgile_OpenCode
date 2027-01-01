/**
 * PRQ-7, on `/account/git-accounts`: the person's own key for the commits in their name in one organisation (docs/cloud/signed-commits.md). They
 * make it or bring one, enter it at their account at each Git server, and change it or take it away. Without one the organisation's signs, and
 * they stay the author. Nobody else sees or changes it.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PersonGitOrganisation, PersonGitPlace, SigningKeys } from '@nexgile/platform-client'
import { Notice, SecondaryButton } from '../pages/page-parts'
import { ConfirmDialog } from '../settings/components/ConfirmDialog'
import { ProblemNotice } from '../settings/components/ProblemNotice'
import { newKeyBody, placeName, checkWords, type SigningRefusal } from '../settings/signing/signing-model'
import { EndedKeys, KeyBox, longDate, MadeLine, NewKeyDialog, Pill, refusalOf, WhereToEnterDialog } from '../settings/signing/SigningKeyParts'
import { platform } from '../shell/platform'
import { spaceName } from '../shell/spaces'

type Open = 'new' | 'stop' | 'where' | 'whereNext' | 'now' | 'cancel'

/** Where the person's key can be entered: the servers at which their account works. */
export const keyPlaces = (places: readonly PersonGitPlace[]) =>
  places.flatMap(({ state, keyPage, provider, host, baseUrl }) =>
    state === 'valid' && keyPage !== undefined ? [{ provider, host, baseUrl, keyPage, product: provider === 'bitbucket' ? (host.startsWith('bitbucket.org') ? 'cloud' as const : 'data_center' as const) : null }] : [])

export function OwnSigningKey({ org, onStale }: { org: PersonGitOrganisation; /** Somebody (another tab) changed it: the page is read again. */ onStale(): void }) {
  const { t } = useTranslation()
  const [signing, setSigning] = useState<SigningKeys | undefined>(org.signing)
  const [read, setRead] = useState(org.signing)
  const [open, setOpen] = useState<Open | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const [problem, setProblem] = useState<SigningRefusal | null>(null)
  // the page read the list again
  if (read !== org.signing) {
    setRead(org.signing)
    setSigning(org.signing)
  }
  if (!signing) return null
  const { key, next } = signing
  const places = keyPlaces(org.places)

  const changed = (answer: SigningKeys, words: string, then: Open | null = null) => {
    setSigning(answer)
    setSaid(words)
    setProblem(null)
    setOpen(then)
  }
  const isLate = (found: SigningRefusal) => {
    setOpen(null)
    setSaid(null)
    setProblem(found)
    onStale()
  }
  const act = async (run: () => Promise<SigningKeys>, words: string) => {
    try {
      changed(await run(), words)
    } catch (error) {
      const found = refusalOf(error)
      if (!found.isStale) throw error
      isLate(found)
    }
  }
  const show = (what: Open) => {
    setSaid(null)
    setProblem(null)
    setOpen(what)
  }
  const at = open === 'whereNext' ? next : open === 'where' ? key : null
  return (
    <>
      <OwnSigningKeyView org={org} signing={signing} said={said} problem={problem} onOpen={show} />
      {open === 'new' && (
        <NewKeyDialog
          what={{ owner: 'person', key }}
          help={t(key ? 'web.settings.git.signing.new.changeHelp' : 'web.account.gitAccounts.signing.firstHelp')}
          onSend={async (form) => {
            const answer = await platform.call('me.gitSigning.add', { body: { orgId: org.id, ...newKeyBody({ owner: 'person', key }, form) } })
            changed(answer, t(answer.next ? 'web.settings.git.signing.said.waits' : 'web.account.gitAccounts.signing.signs'), answer.next ? 'whereNext' : 'where')
          }}
          onStop={key ? () => show('stop') : undefined}
          onClose={() => setOpen(null)}
          onStale={isLate}
        />
      )}
      {at && <WhereToEnterDialog signingKey={at} account={null} places={places} onClose={() => setOpen(null)} />}
      {open === 'stop' && key && (
        <ConfirmDialog
          name="remove-own-signing-key"
          danger
          title={t('web.account.gitAccounts.signing.stopTitle')}
          description={<p>{t('web.account.gitAccounts.signing.stopBody')}</p>}
          confirmLabel={t('web.account.gitAccounts.signing.stop')}
          busyLabel={t('web.settings.git.commitNames.saving')}
          describe={refusalOf}
          onClose={() => setOpen(null)}
          onConfirm={() => act(() => platform.call('me.gitSigning.remove', { params: { orgId: org.id, keyId: key.id } }), t('web.account.gitAccounts.signing.stopped'))}
        />
      )}
      {open === 'now' && next && (
        <ConfirmDialog
          name="use-own-signing-key-now"
          title={t('web.settings.git.signing.next.nowTitle')}
          description={<p>{t('web.settings.git.signing.next.nowBody')}</p>}
          confirmLabel={t('web.settings.git.signing.next.now')}
          busyLabel={t('web.settings.git.commitNames.saving')}
          describe={refusalOf}
          onClose={() => setOpen(null)}
          onConfirm={() => act(() => platform.call('me.gitSigning.update', { params: { orgId: org.id, keyId: next.id }, body: { signsNow: true } }), t('web.settings.git.signing.said.changed'))}
        />
      )}
      {open === 'cancel' && next && (
        <ConfirmDialog
          name="keep-own-signing-key"
          title={t('web.settings.git.signing.next.cancelTitle')}
          description={<p>{t('web.settings.git.signing.next.cancelBody')}</p>}
          confirmLabel={t('web.settings.git.signing.next.cancel')}
          busyLabel={t('web.settings.git.commitNames.saving')}
          describe={refusalOf}
          onClose={() => setOpen(null)}
          onConfirm={() => act(() => platform.call('me.gitSigning.remove', { params: { orgId: org.id, keyId: next.id } }), t('web.settings.git.signing.said.kept'))}
        />
      )}
    </>
  )
}

/** The section once read (tested on its own: `own-signing-key.test.tsx`). */
export function OwnSigningKeyView({ org, signing, said, problem, onOpen }: { org: Pick<PersonGitOrganisation, 'name' | 'personal' | 'places'>; signing: SigningKeys; said: string | null; problem: SigningRefusal | null; onOpen(what: Open): void }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const { key, next, ended } = signing
  const verified = org.places.filter(place => place.signature)
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3 border-t border-border pt-4 text-label-sm" data-own-signing={key ? 'on' : 'off'}>
      <h3 id={id} className="text-label font-semibold">{t('web.account.gitAccounts.signing.title')}</h3>
      <p className="text-secondary">{key ? <MadeLine signingKey={{ ...key, createdBy: null }} /> : t('web.account.gitAccounts.signing.none', { name: spaceName(org, t) })}</p>
      {key
        ? (
            <KeyBox publicKey={key.publicKey} onWhere={() => onOpen('where')}>
              {!next && <SecondaryButton className="!px-3 !text-label-sm" onClick={() => onOpen('new')} data-signing-change="">{t('web.settings.git.signing.change')}</SecondaryButton>}
            </KeyBox>
          )
        : <div><SecondaryButton onClick={() => onOpen('new')} data-signing-make="">{t('web.settings.git.signing.make')}</SecondaryButton></div>}
      {key && verified.length > 0 && (
        <ul className="flex flex-col gap-1" data-own-signing-said="">
          {verified.map(place => (
            <li key={place.baseUrl} className="flex min-w-0 flex-wrap items-center gap-2" data-signing-said-at={place.host}>
              {place.signature!.result === 'verified'
                ? <Pill tone="good">{t('web.settings.git.signing.mark.verified', { host: placeName(place, t) })}</Pill>
                : <span className="wrap-anywhere">{checkWords(place.signature!, place, place.person?.email ?? '', t)}</span>}
            </li>
          ))}
        </ul>
      )}
      {next && (
        <section aria-labelledby={`${id}-next`} className="flex min-w-0 flex-col gap-3 rounded-lg border border-border p-4" data-signing-next="">
          <h4 id={`${id}-next`} className="font-semibold">{t('web.settings.git.signing.next.title', { date: longDate(next.signsFrom, i18n.language) })}</h4>
          <p className="text-secondary">{t('web.settings.git.signing.next.help')}</p>
          <KeyBox publicKey={next.publicKey} onWhere={() => onOpen('whereNext')}>
            <SecondaryButton className="!px-3 !text-label-sm" onClick={() => onOpen('now')} data-signing-now="">{t('web.settings.git.signing.next.now')}</SecondaryButton>
            <SecondaryButton className="!px-3 !text-label-sm" onClick={() => onOpen('cancel')} data-signing-cancel="">{t('web.settings.git.signing.next.cancel')}</SecondaryButton>
          </KeyBox>
        </section>
      )}
      <EndedKeys keys={ended} />
      <div role="status" data-press-result="" className="contents">{said && <Notice tone="info">{said}</Notice>}</div>
      {problem && <ProblemNotice problem={problem} />}
    </section>
  )
}
