/** Why a run that tries a draft does not get what it asks for: the settings do not mark this connection for tests. */
export const notForTests = (connection: string): string => `The connection "${connection}" is not marked as one for tests in this area, and a draft that somebody tries reaches no other.`
