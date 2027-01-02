/**
 * Encrypts everything anew with the first key of the settings, so that an older one opens nothing in the database any more (RTM-8, #1643): after a
 * key has leaked, or because its time is over. The programs work on meanwhile. Each page is a transaction of its own, so whoever stops this in
 * the middle starts it again, and two of them share the work.
 *
 * What the keys protect is not touched: the personal data of a case is encrypted with the key of the case, and only this one is encrypted anew.
 */
import { checkSeal, sealSetting } from '../area-settings/seal.ts'
import { createSealer } from '../content-checks/seal.ts'
import { sameValueKey } from '../content-checks/find.ts'
import { aboutHiddenValue, NOT_KEPT, openKeptValue } from '../content-checks/stored-hidden-values.ts'
import { CannotDecrypt, type RuntimeKeys, unwrapCaseKey, wrapCaseKey } from '../record/case-keys.ts'
import { RecordSeals } from '../document-records/seals.ts'
import { checkRulesSeal, sealRules } from '../organization-rules/seal.ts'
import { aboutMarker } from '../knowledge-sources/there.ts'
import { sealMarkAnew } from '../said-no/prints.ts'
import { openSecret, sealSecret, type SealedPlace, type SealedSecret } from '../secrets/stored.ts'
import { SecretUnreadable } from '../secrets/unreadable.ts'
import { checkTrustSeal, sealTrust } from '../studio-trust/seal.ts'
import {
  type AdminTx, type AreaTx, type CallPart, type EncryptedAlertSecret, type EncryptedCallBack, type EncryptedChannelSecret, type EncryptedChannelText, type EncryptedEventSecret, type EncryptedMarker, type EncryptedSecret, type EncryptedValue, type EncryptedWebhookSecret, type FindSeal, getStudioLink, holdOrganizationRules, holdStudioTrust, type KeyUse, leavePrintsTo, listAreas, listStudioTrust, type MarkSeal, putAlertSecretKey, putCallBackKey, putAccount, putAreaAccount, putCaseKeys, putChannelSecretKey, putChannelText, putCheckKey, putEncryptedCall, putEncryptedSessions, putEventMessageKey, putEventSecretKey, putGuardMapKey, putFileKey, putFindSeal, putHiddenValues, putMarker, putMarkSeal, putNamed, putOutsideLink, putQuestionKey, putRequestSeal, putRulesSeal, putStartListKey, putRunFileKey, putSettingSeal, putStoredSecret, putTrustSeal, putWebhookSecretKey, renewStudioKey, type Store,
  takeAccounts, takeAlertSecrets, takeAreaAccounts, takeCallBackSecrets, takeCaseKeys, takeChannelSecrets, takeChannelTexts, takeEncryptedCalls, takeEncryptedChecks, takeEncryptedQuestions, takeEncryptedSessions, takeEventMessageKeys, takeEventSecrets, takeGuardMaps, takeFileKeys, takeFindSeals, takeHiddenValues, takeMarkers, takeMarkSeals, takeNamed, takeOutsideLinks, takeRequestSeals, takeStartListKeys, takeRunFileKeys, takeSealedRules, takeSealedSettings, takeStoredSecrets, takeWebhookSecrets,
} from '../store/index.ts'

export interface RenewOptions {
  store: Store
  keys: RuntimeKeys
  /** What the sign-in keeps for a session, with the first key. Null: it does not open, and the person signs in once more. */
  renewSession(id: string, sealed: Uint8Array): Uint8Array | null
}

/** Something whose key is there and that does not open all the same: its bytes were changed. It stays as it is. */
export interface NotOpened {
  areaId: string | null
  use: KeyUse
  id: string
}

export interface RenewListener {
  notOpened(one: NotOpened): Promise<void> | void
  /** After each page. */
  progress?(renewed: number): Promise<void> | void
}

const AT_ONCE = 500
/** Each version of the rules of the organisation has its whole file, over which the seal goes. */
const RULES_AT_ONCE = 20

/** One page of one kind: what it took, where it goes on, and what of it does not open. */
interface Page<Cursor> {
  taken: number
  renewed: number
  after: Cursor | null
  notOpened: string[]
}

/**
 * Goes through everything once, and answers how much it has encrypted anew. What somebody else held at that moment, or an older program encrypted
 * meanwhile, is left: call it again until it finds nothing.
 */
export async function renewOnce({ store, keys, renewSession }: RenewOptions, listener: RenewListener): Promise<number> {
  const others = [...keys.keys.keys()].filter((name) => name !== keys.current)
  if (others.length === 0) return 0
  let renewed = 0

  const through = async <Cursor>(areaId: string | null, use: KeyUse, page: (after: Cursor | null) => Promise<Page<Cursor>>) => {
    for (let after: Cursor | null = null; ; ) {
      const done: Page<Cursor> = await page(after)
      renewed += done.renewed
      for (const id of done.notOpened) await listener.notOpened({ areaId, use, id })
      if (done.renewed > 0) await listener.progress?.(renewed)
      if (done.taken < AT_ONCE) return
      after = done.after
    }
  }
  const inArea = <Row, Cursor>(areaId: string, use: KeyUse, take: (tx: AreaTx, after: Cursor | null) => Promise<Row[]>, of: { cursor(row: Row): Cursor; id(row: Row): string; anew(row: Row): Row; put(tx: AreaTx, rows: Row[]): Promise<void> }) =>
    through<Cursor>(areaId, use, (after) => store.inArea(areaId, async (tx) => {
      const rows = await take(tx, after)
      const { anew, notOpened } = split(rows, of)
      if (anew.length > 0) await of.put(tx, anew)
      return { taken: rows.length, renewed: anew.length, after: rows.length === 0 ? null : of.cursor(rows.at(-1)!), notOpened }
    }, 'keys.renew'))

  const from = { keys: others, limit: AT_ONCE }
  const sealer = createSealer(keys)
  const records = new RecordSeals(sealer)
  const anew = (place: SealedPlace, sealed: SealedSecret): SealedSecret => (sealed.keyId === keys.current ? sealed : sealSecret(keys, place, openSecret(keys, place, sealed)))
  const each = <Row>(put: (tx: AreaTx, row: Row) => Promise<void>) => async (tx: AreaTx, rows: Row[]) => {
    for (const row of rows) await put(tx, row)
  }

  for (const { id: areaId } of await store.asAdministrator(listAreas, 'keys.areas')) {
    await inArea(areaId, 'case', (tx, after: string | null) => takeCaseKeys(tx, { ...from, after: after ?? '' }), {
      cursor: ({ caseId }) => caseId, id: ({ caseId }) => caseId, put: putCaseKeys,
      anew: ({ caseId, key }) => ({ caseId, key: wrapCaseKey(keys, { areaId, caseId }, unwrapCaseKey(keys, { areaId, caseId }, key)) }),
    })
    await inArea(areaId, 'hidden_value', async (tx, after: { caseId: string; kind: 'card'; number: number } | null) => (await takeHiddenValues(tx, { ...from, after })).map((row): EncryptedValue & { digest: string | null } => ({ ...row, digest: null })), {
      cursor: ({ caseId, kind, number }) => ({ caseId, kind: kind as 'card', number }), id: ({ caseId, kind, number }) => `${caseId}: ${kind} ${number}`, put: putHiddenValues,
      anew(row) {
        const [about, value] = [aboutHiddenValue({ areaId, caseId: row.caseId }, row.kind), openKeptValue(sealer, { areaId, caseId: row.caseId }, row)]
        const { bytes, keyId } = sealer.seal(value, about)
        // of a value that nobody keeps, only the digest of before can still find it, as long as its key is there
        return { ...row, ciphertext: bytes, keyId, digest: value === NOT_KEPT ? null : sealer.digests(row.kind === 'moved_by' ? value : sameValueKey({ kind: row.kind, value }), about)[0]! }
      },
    })
    await inArea(areaId, 'secret', (tx, after: Pick<EncryptedSecret, 'name' | 'isOld'> | null) => takeStoredSecrets(tx, { ...from, after }), {
      cursor: ({ name, isOld }) => ({ name, isOld }), id: ({ name, isOld }) => (isOld ? `the old one of ${name}` : name), put: each(putStoredSecret),
      anew: (row) => ({ ...row, ...anew(['secret', areaId, row.name], row) }),
    })
    await inArea(areaId, 'secret', (tx, after: Pick<EncryptedWebhookSecret, 'webhookId' | 'number'> | null) => takeWebhookSecrets(tx, { ...from, after }), {
      cursor: ({ webhookId, number }) => ({ webhookId, number }), id: ({ webhookId }) => `webhook ${webhookId}`, put: each(putWebhookSecretKey),
      anew: (row) => ({ ...row, ...anew(['webhook', areaId, row.webhookId, String(row.number)], row) }),
    })
    await inArea(areaId, 'secret', (tx, after: Pick<EncryptedCallBack, 'runId' | 'id'> | null) => takeCallBackSecrets(tx, { ...from, after }), {
      cursor: ({ runId, id }) => ({ runId, id }), id: ({ runId }) => `call back of the task ${runId}`, put: each(putCallBackKey),
      anew: (row) => ({ ...row, ...anew(['task_call_back', areaId, row.runId, row.id], row) }),
    })
    await inArea(areaId, 'secret', (tx, after: Pick<EncryptedChannelSecret, 'kind' | 'name'> | null) => takeChannelSecrets(tx, { ...from, after }), {
      cursor: ({ kind, name }) => ({ kind, name }), id: ({ kind, name }) => `${name} of ${kind}`, put: each(putChannelSecretKey),
      anew: (row) => ({ ...row, ...anew(['channel_secret', areaId, row.kind, row.name], row) }),
    })
    await inArea(areaId, 'secret', (tx, after: Pick<EncryptedAlertSecret, 'alert' | 'way' | 'number'> | null) => takeAlertSecrets(tx, { ...from, after }), {
      cursor: ({ alert, way, number }) => ({ alert, way, number }), id: ({ alert, way }) => `${way} of the alert ${alert}`, put: each(putAlertSecretKey),
      anew: (row) => ({ ...row, ...anew(['alert', areaId, row.alert, row.way, String(row.number)], row) }),
    })
    await inArea(areaId, 'account', (tx, after: { connection: string; personId: string } | null) => takeAccounts(tx, { ...from, after }), {
      cursor: ({ connection, personId }) => ({ connection, personId }), id: ({ connection, personId }) => `${personId} at ${connection}`, put: each(putAccount),
      anew: (row) => ({ ...row, ...anew(['access', areaId, row.connection, row.personId], row) }),
    })
    await inArea(areaId, 'account', (tx, after: string | null) => takeAreaAccounts(tx, { ...from, after: after ?? '' }), {
      cursor: ({ connection }) => connection, id: ({ connection }) => `the area at ${connection}`, put: each(putAreaAccount),
      anew: (row) => ({ ...row, ...anew(['area_access', areaId, row.connection], row) }),
    })
    await inArea(areaId, 'worker_call', (tx, after: string | null) => takeEncryptedCalls(tx, { ...from, after: after ?? '' }), {
      cursor: ({ id }) => id, id: ({ id }) => id, put: each(putEncryptedCall),
      anew: ({ id, parts }) => ({ id, parts: Object.fromEntries(Object.entries(parts).map(([part, sealed]) => [part, anew(['worker_call', areaId, id, part as CallPart], sealed)])) }),
    })
    await inArea(areaId, 'channel_text', (tx, after: Pick<EncryptedChannelText, 'what' | 'id'> | null) => takeChannelTexts(tx, { ...from, after }), {
      cursor: ({ what, id }) => ({ what, id }), id: ({ what, id }) => `${what} ${id}`, put: each(putChannelText),
      anew: (row) => ({ ...row, ...anew([row.what, areaId, row.id], row) }),
    })
    // the bytes stay as they are: only the key that opens them is encrypted anew
    await inArea(areaId, 'file', (tx, after: string | null) => takeFileKeys(tx, { ...from, after: after ?? '' }), {
      cursor: ({ id }) => id, id: ({ id }) => id, put: each(putFileKey),
      anew: (row) => ({ ...row, ...anew(['file', areaId, row.id], row) }),
    })
    // nobody can make these without the texts. Where the first key has made some too, the others are needed no more
    await store.inArea(areaId, (tx) => leavePrintsTo(tx, { key: keys.current, keys: others }), 'keys.renew')
    await inArea(areaId, 'setting', (tx, after: number | null) => takeSealedSettings(tx, { ...from, after: after ?? 0 }), {
      cursor: ({ number }) => number, id: ({ name, number }) => `${name}, change ${number}`, put: each(putSettingSeal),
      anew(row) {
        // whoever wrote it without a key gets no seal of ours for it now
        if (checkSeal(keys, areaId, row) !== 'right') throw new CannotDecrypt('The Runtime has not made this change')
        return { ...row, ...sealSetting(keys, areaId, row) }
      },
    })
    await inArea(areaId, 'run_question', (tx, after: string | null) => takeEncryptedQuestions(tx, { ...from, after }), {
      cursor: ({ id }) => id, id: ({ id }) => id, put: each(putQuestionKey),
      anew: (row) => ({ ...row, ...anew(['run_question', areaId, row.id], row) }),
    })
    // as with a file: its lines stay as they are
    await inArea(areaId, 'start_list', (tx, after: string | null) => takeStartListKeys(tx, { ...from, after }), {
      cursor: ({ id }) => id, id: ({ id }) => id, put: each(putStartListKey),
      anew: (row) => ({ ...row, ...anew(['start_list', areaId, row.id], row) }),
    })
    await inArea(areaId, 'run_file', (tx, after: string | null) => takeRunFileKeys(tx, { ...from, after }), {
      cursor: ({ id }) => id, id: ({ id }) => id, put: each(putRunFileKey),
      anew: (row) => ({ ...row, ...anew(['run_file', areaId, row.id], row) }),
    })
    await inArea(areaId, 'connection_check', (tx, after: string | null) => takeEncryptedChecks(tx, { ...from, after }), {
      cursor: ({ connection }) => connection, id: ({ connection }) => connection, put: each(putCheckKey),
      anew: (row) => ({ ...row, ...anew(['connection_check', areaId, row.connection], row) }),
    })
    await inArea(areaId, 'guard_map', (tx, after: string | null) => takeGuardMaps(tx, { ...from, after }), {
      cursor: ({ id }) => id, id: ({ id }) => id, put: each(putGuardMapKey),
      anew: (row) => ({ ...row, ...anew(['guard_map', areaId, row.id], row) }),
    })
    await inArea(areaId, 'person_request', (tx, after: number | null) => takeRequestSeals(tx, { ...from, after }), {
      cursor: ({ number }) => number, id: ({ number }) => String(number), put: each(putRequestSeal),
      anew: (row) => ({ ...row, ...anew(['person_request', areaId, String(row.number)], row) }),
    })
    await inArea(areaId, 'person_request', (tx, after: Pick<FindSeal, 'number' | 'place' | 'id'> | null) => takeFindSeals(tx, { ...from, after }), {
      cursor: ({ number, place, id }) => ({ number, place, id }), id: ({ number, place }) => `${number}, ${place}`, put: each(putFindSeal),
      anew: (row) => ({ ...row, ...anew(['person_request', areaId, String(row.number), row.place, row.id], row) }),
    })
    await inArea(areaId, 'person_request', async (tx, after: Pick<MarkSeal, 'number' | 'mark'> | null) => (await takeMarkSeals(tx, { ...from, after })).map((row): MarkSeal & { prints: string[] } => ({ ...row, prints: [] })), {
      cursor: ({ number, mark }) => ({ number, mark }), id: ({ number, mark }) => `a no ${number}, ${mark}`, put: each((tx, row) => putMarkSeal(tx, row, row.prints)),
      anew(row) {
        const { written, prints } = sealMarkAnew(sealer, areaId, row)
        return { ...row, ...written, prints }
      },
    })
    await inArea(areaId, 'secret', (tx, after: Pick<EncryptedEventSecret, 'triggerId' | 'number'> | null) => takeEventSecrets(tx, { ...from, after }), {
      cursor: ({ triggerId, number }) => ({ triggerId, number }), id: ({ triggerId }) => `the events of ${triggerId}`, put: each(putEventSecretKey),
      anew: (row) => ({ ...row, ...anew(['event_secret', areaId, row.triggerId, String(row.number)], row) }),
    })
    // as with a file: the message stays as it is
    await inArea(areaId, 'event_message', (tx, after: string | null) => takeEventMessageKeys(tx, { ...from, after: after ?? '' }), {
      cursor: ({ id }) => id, id: ({ id }) => id, put: each(putEventMessageKey),
      anew: (row) => ({ ...row, ...anew(['event_message', areaId, row.id], row) }),
    })
    await inArea(areaId, 'source_marker', (tx, after: Pick<EncryptedMarker, 'source' | 'number'> | null) => takeMarkers(tx, { ...from, after }), {
      cursor: ({ source, number }) => ({ source, number }), id: ({ source, number }) => `the source ${source}${number === 0 ? '' : number === -1 ? ', where it was looked at last' : `, reading ${number}`}`, put: each(putMarker),
      anew(row) {
        const { bytes, keyId } = sealer.seal(sealer.open({ bytes: row.ciphertext, keyId: row.keyId }, aboutMarker(areaId, row.source)), aboutMarker(areaId, row.source))
        return { ...row, ciphertext: bytes, keyId }
      },
    })
    await inArea(areaId, 'document_record', (tx, after: string | null) => takeNamed(tx, { ...from, after: after ?? '0' }), {
      cursor: ({ id }) => id, id: ({ id, kind }) => `the record ${id} of ${kind}`, put: each(putNamed),
      anew(row) {
        const said = records.open(areaId, row.kind, row)
        const { bytes, keyId } = records.seal(areaId, row.kind, said)
        // while a base is compared for the first time nobody finds anything by its marks, and it begins anew when the program does
        return { ...row, ciphertext: bytes, keyId, mark: row.isSure && row.space !== null ? records.markOf(areaId, row.space, said.keys[0]!) : row.mark, saidMark: records.saidMarkOf(areaId, row.kind, said.said) }
      },
    })
    await inArea(areaId, 'outside_link', (tx, after: string | null) => takeOutsideLinks(tx, { ...from, after: after ?? '' }), {
      cursor: ({ id }) => id, id: ({ id }) => id, put: each(putOutsideLink),
      anew: (row) => ({ ...row, ...anew(['outside_link', areaId, row.id], row) }),
    })
  }

  await through<string>(null, 'session', (after) => store.asAdministrator(async (tx: AdminTx) => {
    const rows = await takeEncryptedSessions(tx, { ...from, after: after ?? '' })
    const all = rows.map(({ id, refreshToken }) => ({ id, refreshToken: renewSession(id, refreshToken) }))
    const done = all.filter((one): one is { id: string; refreshToken: Uint8Array } => one.refreshToken !== null)
    if (done.length > 0) await putEncryptedSessions(tx, done)
    return { taken: rows.length, renewed: done.length, after: rows.at(-1)?.id ?? null, notOpened: all.filter(({ refreshToken }) => refreshToken === null).map(({ id }) => id) }
  }, 'keys.renew'))

  await through<string>(null, 'studio', () => store.asAdministrator(async (tx: AdminTx) => {
    const link = await getStudioLink(tx)
    if (!link || !others.includes(link.keyId)) return { taken: 0, renewed: 0, after: null, notOpened: [] }
    const { anew: done, notOpened } = split([{ ciphertext: link.privateKey, keyId: link.keyId }], { id: () => link.runtimeId, anew: (sealed) => anew(['studio', link.runtimeId], sealed) })
    if (done[0]) await renewStudioKey(tx, link.publicKey, done[0])
    return { taken: 1, renewed: done.length, after: null, notOpened }
  }, 'keys.renew'))

  await through<number>(null, 'studio_trust', () => store.asAdministrator(async (tx: AdminTx) => {
    await holdStudioTrust(tx)
    const { anew: done, notOpened } = split((await listStudioTrust(tx)).filter(({ keyId }) => others.includes(keyId)), {
      id: ({ change }) => `change ${change}`,
      anew(row) {
        // as with a setting: what this Runtime has not sealed gets no seal of ours now
        if (checkTrustSeal(keys, row) !== 'right') throw new CannotDecrypt('The Runtime has not made this change')
        return sealTrust(keys, row)
      },
    })
    for (const row of done) await putTrustSeal(tx, row)
    // all of them at once: there are few
    return { taken: 0, renewed: done.length, after: null, notOpened }
  }, 'keys.renew'))

  await through<number>(null, 'organization_rules', (after) => store.asAdministrator(async (tx: AdminTx) => {
    await holdOrganizationRules(tx)
    const rows = await takeSealedRules(tx, { keys: others, after: after ?? 0, limit: RULES_AT_ONCE })
    const { anew: done, notOpened } = split(rows, {
      id: ({ change }) => `change ${change}`,
      anew(row) {
        if (checkRulesSeal(keys, row) !== 'right') throw new CannotDecrypt('The Runtime has not made this change')
        return sealRules(keys, row)
      },
    })
    for (const row of done) await putRulesSeal(tx, row)
    return { taken: rows.length < RULES_AT_ONCE ? 0 : AT_ONCE, renewed: done.length, after: rows.at(-1)?.change ?? null, notOpened }
  }, 'keys.renew'))
  return renewed
}

function split<Row>(rows: readonly Row[], { id, anew }: { id(row: Row): string; anew(row: Row): Row }): { anew: Row[]; notOpened: string[] } {
  const done = { anew: [] as Row[], notOpened: [] as string[] }
  for (const row of rows) {
    try {
      done.anew.push(anew(row))
    } catch (err) {
      if (!(err instanceof CannotDecrypt) && !(err instanceof SecretUnreadable)) throw err
      done.notOpened.push(id(row))
    }
  }
  return done
}
