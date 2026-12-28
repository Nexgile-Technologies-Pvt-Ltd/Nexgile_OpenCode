/** The same for a knowledge base of the area. */
export const noStandIn = (connection: string): string => `The connection "${connection}" leads to a knowledge base that is not marked for tests, and a draft that somebody tries reaches no other. Name documents of this package that stand in for it, with "test_documents" at the connection, or mark a knowledge base for tests.`

/** Why a run that tries a draft does not get what it asks for: the settings do not mark this connection for tests. */
export const notForTests = (connection: string): string => `The connection "${connection}" is not marked as one for tests in this area, and a draft that somebody tries reaches no other.`
