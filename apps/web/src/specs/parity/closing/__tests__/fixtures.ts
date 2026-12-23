/** RPL-9: a list for closing an old shop, for the unit tests of its page. */
import { NO_CLOSING_DETAILS, type Closing, type ClosingDate, type ClosingList, type ClosingPoint } from '@nexgile/platform-client'

const id = (n: number) => `01a2273d-97a2-7000-9e62-9000000000${String(n).padStart(2, '0')}`
export const ID = { list: id(1), data: id(2), feed: id(3), read: id(4), gone: id(5), document: id(6), me: id(7), other: id(8), proposal: id(9), check: id(10), file: id(11), item: id(12), plan: id(13) }
export const AT = '2026-12-20T09:00:00.000Z'
export const EVIL = '<img src=x onerror=alert(1)>'
export const OTHER = { userId: ID.other, name: 'Olivia Owner' }
export const ME = { userId: ID.me, name: 'Eddie Editor' }

export const point = (over: Partial<ClosingPoint> = {}): ClosingPoint => ({ id: ID.data, version: 3, kind: 'data_keep', madeBy: 'template', name: 'Invoices', note: null, unknown: null, details: { ...NO_CLOSING_DETAILS, keepYears: 10, where: 'Archive shelf 4' }, sources: [], owner: null, item: null, proof: null, second: null, done: false, ...over })
export const feed = (over: Partial<ClosingPoint> = {}) => point({ id: ID.feed, kind: 'interface', name: 'Stock feed', details: { ...NO_CLOSING_DETAILS, otherSide: 'Warehouse' }, ...over })
export const proof = (over: Partial<NonNullable<ClosingPoint['proof']>> = {}): NonNullable<ClosingPoint['proof']> => ({ kind: 'text', text: 'Read 20 invoices from the archive.', file: null, by: OTHER, at: AT, ...over })
export const date = (over: Partial<ClosingDate> = {}): ClosingDate => ({ id: ID.read, version: 2, kind: 'read_sample', name: 'Read a sample from the archive: Invoices', pointId: ID.data, dueOn: '2027-12-20', everyYears: 1, role: 'admin', doneOn: null, due: false, waitsForSecond: false, checks: [], ...over })
export const list = (over: Partial<ClosingList> = {}): ClosingList => ({ id: ID.list, version: 7, points: [point(), feed()], dates: [], proposal: null, closed: null, ...over })
export const closing = (over: Partial<Closing> = {}): Closing => ({ enabled: true, mayEdit: true, mayClose: true, mayKeepDates: true, old: { name: 'Old shop', readOnly: true }, list: list(), ...over })
