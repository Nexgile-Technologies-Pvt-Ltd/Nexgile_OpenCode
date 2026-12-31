/**
 * The places outside of the network that a Runtime knows for the code and the browsers of agents (docs/agents/outside-places.md), with the names of their
 * companies, for whoever says in the rules of an organisation which of them may be used. A test of the Runtime holds the two lists together.
 */
export const KNOWN_OUTSIDE_PLACES: Readonly<Record<string, string>> = {
  browserbase: 'Browserbase',
  e2b: 'E2B',
}
