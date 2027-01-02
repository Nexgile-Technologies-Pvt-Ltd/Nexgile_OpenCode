import { describe, expect, test } from 'bun:test'
import { DbDeadlockError, DbNewShapeError, DbPoolTimeoutError, DbStatementTimeoutError, DbUnavailableError, isBehindPooler, isConnectionError, isDbUnavailable, isRowGone, lacksSharedMemory, mapDbError, sqlState, takesNoChanges } from '../errors.ts'
import { inetOrNull, AUDIT_ACTION } from '../audit-writer.ts'

const pgError = (errno: string) => Object.assign(new Error(`pg ${errno}`), { errno })

describe('database errors', () => {
  test('sqlState reads Bun (errno) and postgres package (code) errors', () => {
    expect(sqlState(pgError('57014'))).toBe('57014')
    expect(sqlState(Object.assign(new Error('x'), { code: '42P01' }))).toBe('42P01')
    expect(sqlState(Object.assign(new Error('x'), { code: 'ERR_POSTGRES_CONNECTION_CLOSED' }))).toBeUndefined()
    expect(sqlState(null)).toBeUndefined()
    expect(sqlState('57014')).toBeUndefined()
  })

  test('what PgBouncer says itself has the code that PostgreSQL gives the same thing', () => {
    const said = (message: string) => sqlState(Object.assign(new Error(message), { errno: '08P01' }))
    for (const words of ['SASL authentication failed', 'password authentication failed', 'no such user']) expect(said(words)).toBe('28P01')
    expect(said('no such database: sales')).toBe('3D000')
    for (const words of ['no more connections allowed (max_client_conn)', 'query_wait_timeout']) expect(said(words)).toBe('53300')
    // the way is broken, or the server speaks another language
    for (const words of ['server login has been failing, try again later (server_login_retry)', 'pgbouncer cannot connect to server', 'invalid message format', '']) expect(said(words)).toBe('08P01')
    // the same words of anybody else
    expect(sqlState(Object.assign(new Error('no such user'), { code: '22023' }))).toBe('22023')
  })

  test('a pooler that refuses the settings of a connection is named, and is no server that is away', () => {
    const said = (message: string, errno = '08P01') => Object.assign(new Error(message), { errno })
    const refused = said('unsupported startup parameter: bytea_output')
    expect(isBehindPooler(refused)).toBe(true)
    const shown = mapDbError(refused, 'connect') as DbUnavailableError
    expect([shown.reason, shown.message, isBehindPooler(shown)]).toEqual(['connection', 'The address of the database leads to a pooler, such as PgBouncer, and not to the server itself', true])
    for (const other of [said('pgbouncer cannot connect to server'), said('unsupported startup parameter: bytea_output', '42601'), said('x', '57P01'), null, 'unsupported startup parameter']) expect(isBehindPooler(other)).toBe(false)
  })

  test('a change that names a row which is gone is told from a row that others still name, in the language of any server', () => {
    const said = (message: string, errno = '23503') => isRowGone(Object.assign(new Error(message), { errno }))
    for (const words of [
      'insert or update on table "code_import_comparisons" violates foreign key constraint "code_import_comparisons_org_id_import_id_fkey"',
      'Einfügen oder Aktualisieren in Tabelle »code_import_comparisons« verletzt Fremdschlüssel-Constraint »code_import_comparisons_org_id_import_id_fkey«',
      'une instruction insert ou update sur la table « code_import_comparisons » viole la contrainte de clé\nétrangère « code_import_comparisons_org_id_import_id_fkey »',
      'テーブル"code_import_comparisons"への挿入、更新は外部キー制約"code_import_comparisons_org_id_import_id_fkey"に違反しています',
      '插入或更新表 "code_import_comparisons" 违反外键约束 "code_import_comparisons_org_id_import_id_fkey"',
    ]) expect([words, said(words)]).toEqual([words, true])
    for (const words of [
      'update or delete on table "code_imports" violates foreign key constraint "code_import_comparisons_org_id_import_id_fkey" on table "code_import_comparisons"',
      // a table whose rows name others of the same table
      'update or delete on table "spec_folders" violates foreign key constraint "spec_folders_parent_fkey" on table "spec_folders"',
      'Aktualisieren oder Löschen in Tabelle »code_imports« verletzt Fremdschlüssel-Constraint »code_import_comparisons_org_id_import_id_fkey« von Tabelle »code_import_comparisons«',
      '',
    ]) expect([words, said(words)]).toEqual([words, false])
    expect(said('duplicate key value violates unique constraint "a_key" of "a"', '23505')).toBe(false)
    for (const other of [null, 'insert or update on table "a" violates foreign key constraint "b"', mapDbError(pgError('40P01'), 'q')]) expect(isRowGone(other)).toBe(false)
  })

  test.each([['ERR_POSTGRES_CONNECTION_REFUSED'], ['ERR_POSTGRES_CONNECTION_FAILED'], ['ERR_POSTGRES_CONNECTION_CLOSED'], ['ECONNREFUSED'], ['ECONNRESET'], ['ERR_POSTGRES_CONNECTION_TIMEOUT']])('code %s is a connection error', (code) => {
    expect(isConnectionError(Object.assign(new Error('x'), { code }))).toBe(true)
  })

  test.each([['08006'], ['08001'], ['57P01'], ['57P03'], ['57P05'], ['53300'], ['25P03']])('SQLSTATE %s is a connection error', (state) => {
    expect(isConnectionError(pgError(state))).toBe(true)
  })

  test.each([['42501'], ['23505'], ['57014'], ['42601']])('SQLSTATE %s is not a connection error', (state) => {
    expect(isConnectionError(pgError(state))).toBe(false)
  })

  test('a database that lets nobody in for a while is away, and a question at the wrong moment is a mistake', () => {
    expect(isConnectionError(Object.assign(pgError('55000'), { severity: 'FATAL' }))).toBe(true)
    expect(isConnectionError(Object.assign(pgError('55000'), { severity: 'ERROR' }))).toBe(false)
  })

  test('mapDbError', () => {
    expect(mapDbError(pgError('57014'), 'q')).toBeInstanceOf(DbStatementTimeoutError)
    const lost = mapDbError(pgError('57P01'), 'q') as DbUnavailableError
    expect(lost).toBeInstanceOf(DbUnavailableError)
    expect(lost.reason).toBe('connection')
    // it reads, and writes again when somebody has made room
    const full = mapDbError(pgError('53100'), 'q')
    expect(full).toMatchObject({ name: 'DbUnavailableError', reason: 'disk_full', queryName: 'q', maybeDone: false })
    expect(isDbUnavailable(full)).toBe(true)
    // the same code for the shared memory of its container, which is no disk: whatever language the server speaks
    for (const words of ['could not resize shared memory segment "/PostgreSQL.1465700236" to 2097152 bytes: No space left on device', 'konnte Größe des Shared-Memory-Segments »/PostgreSQL.7« nicht auf 8 Bytes ändern: Auf dem Gerät ist kein Speicherplatz mehr verfügbar']) {
      const small = mapDbError(Object.assign(new Error(words), { errno: '53100' }), 'q')
      expect(small).toMatchObject({ name: 'DbUnavailableError', reason: 'connection', message: 'The database server has too little shared memory (/dev/shm) for this' })
      expect(lacksSharedMemory(small)).toBe(true)
    }
    expect([full, pgError('53100'), lost, null].map(lacksSharedMemory)).toEqual([false, false, false, false])
    // the other change went on, and this one wrote nothing: who looks at the SQLSTATE still finds it
    const waited = mapDbError(Object.assign(pgError('40P01'), { where: 'while locking tuple (0,3) in relation "work_items"\nSQL statement "SELECT 1"' }), 'q')
    expect(waited).toBeInstanceOf(DbDeadlockError)
    expect(waited).toMatchObject({ reason: 'deadlock', queryName: 'q', maybeDone: false, waitedAt: 'while locking tuple (0,3) in relation "work_items"' })
    expect([isDbUnavailable(waited), sqlState(waited)]).toEqual([true, '40P01'])
    expect((mapDbError(pgError('40P01'), 'q') as DbDeadlockError).waitedAt).toBeUndefined()
    // a table got a column while a statement was known: by PostgreSQL's words, or by the name of its function where it speaks another language
    for (const shape of [Object.assign(new Error('cached plan must not change result type'), { errno: '0A000' }), Object.assign(pgError('0A000'), { routine: 'RevalidateCachedQuery' })]) {
      const grew = mapDbError(shape, 'q')
      expect(grew).toBeInstanceOf(DbNewShapeError)
      expect(grew).toMatchObject({ reason: 'new_shape', queryName: 'q', maybeDone: false })
      expect([isDbUnavailable(grew), sqlState(grew)]).toEqual([true, '0A000'])
    }
    // the same code for what PostgreSQL cannot do at all is a mistake of ours
    const cannot = pgError('0A000')
    expect(mapDbError(cannot, 'q')).toBe(cannot)
    const unique = pgError('23505')
    expect(mapDbError(unique, 'q')).toBe(unique)
    // the copy of another server: whoever asks again finds the new one
    const copy = mapDbError(pgError('25006'), 'q')
    expect(copy).toMatchObject({ name: 'DbUnavailableError', reason: 'connection', message: 'The database takes no changes now', queryName: 'q' })
    expect([copy, pgError('25006'), lost, unique, null].map(takesNoChanges)).toEqual([true, true, false, false, false])
    const timeout = new DbPoolTimeoutError('q', 5000)
    expect(mapDbError(timeout, 'other')).toBe(timeout)
    expect(isDbUnavailable(timeout)).toBe(true)
    expect(isDbUnavailable(unique)).toBe(false)
  })

  test('messages hold no SQL text or connection string', () => {
    const e = mapDbError(Object.assign(new Error('connect postgres://u:secret@h/db'), { code: 'ECONNREFUSED' }), 'q') as Error
    expect(e.message).toBe('The database connection failed')
    expect(new DbPoolTimeoutError('orgs.list', 5003).message).toBe('No free database connection after 5003 ms')
  })
})

describe('audit field checks', () => {
  test('inetOrNull keeps addresses and drops anything else', () => {
    expect(inetOrNull('203.0.113.7')).toBe('203.0.113.7')
    expect(inetOrNull('2001:db8::1')).toBe('2001:db8::1')
    expect(inetOrNull('::ffff:10.0.0.1')).toBe('::ffff:10.0.0.1')
    expect(inetOrNull('fe80::1%eth0')).toBe('fe80::1')
    expect(inetOrNull('::1')).toBe('::1')
    expect(inetOrNull('999.1.1.1')).toBeNull()
    expect(inetOrNull('unknown')).toBeNull()
    expect(inetOrNull("1.1.1.1'; drop")).toBeNull()
    expect(inetOrNull(undefined)).toBeNull()
  })

  test('actions look like area.verb', () => {
    expect(AUDIT_ACTION.test('org.create')).toBe(true)
    expect(AUDIT_ACTION.test('api_token.revoke')).toBe(true)
    expect(AUDIT_ACTION.test('create')).toBe(false)
    expect(AUDIT_ACTION.test('Org.Create')).toBe(false)
  })
})

describe('isDbUnavailable', () => {
  test('recognises the errors of another copy of the module by name and reason', () => {
    const copy = Object.assign(new Error('No free database connection after 5000 ms'), { name: 'DbPoolTimeoutError', reason: 'pool_timeout' })
    expect(isDbUnavailable(copy)).toBe(true)
    expect(isDbUnavailable(Object.assign(new Error('x'), { name: 'DbPoolTimeoutError', reason: 'other' }))).toBe(false)
    expect(isDbUnavailable(Object.assign(new Error('x'), { name: 'TypeError', reason: 'pool_timeout' }))).toBe(false)
    expect(isDbUnavailable({ name: 'DbPoolTimeoutError', reason: 'pool_timeout' })).toBe(false)
  })
})
