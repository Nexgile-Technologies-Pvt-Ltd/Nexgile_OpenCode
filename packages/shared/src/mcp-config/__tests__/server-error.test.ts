/**
 * MCP-06 (#171): plain-language server errors, ported from the Coding Agent's
 * serverErrorMessage.spec.ts, plus the OpenCode wordings (Bun, the pool's own 401).
 */
import { describe, expect, it } from 'bun:test'
import { mcpServerNotAllowedMessage } from '../../managed-settings/match.ts'
import { isSignInError, summariseServerError } from '../server-error.ts'
// server-core's refusal for an OAuth or bearer server without a credential (MCP_AUTH_REQUIRED_ERROR)
const MCP_AUTH_REQUIRED_ERROR = 'HTTP 401 Unauthorized: authentication required. Sign in to use this server.'

describe('summariseServerError', () => {
  it('says nothing when the server reported nothing', () => {
    // A server can be disconnected without having said why; claiming to know the cause
    // would be worse than staying quiet.
    expect(summariseServerError(undefined)).toBeUndefined()
    expect(summariseServerError('')).toBeUndefined()
    expect(summariseServerError('   ')).toBeUndefined()
  })

  it('recognises the 401 the user was actually shown', () => {
    const raw = 'Error POSTing to endpoint (HTTP 401): {"error":"invalid_token","error_description":"Missing Authorization header"}'
    expect(summariseServerError(raw)?.key).toBe('unauthorized')
  })

  it("keeps the transport's own words for the details toggle", () => {
    const raw = 'Error POSTing to endpoint (HTTP 401): {"error":"invalid_token"}'
    // The raw text is hidden, never discarded.
    expect(summariseServerError(raw)?.detail).toBe(raw)
  })

  it.each([
    ['HTTP 403 Forbidden', 'forbidden'],
    // The organisation's list, even for a server named like another failure
    [mcpServerNotAllowedMessage({ allowedMcpServers: ['night'] }, { name: 'timeout-401' })!, 'notAllowed'],
    ['HTTP 429: too many requests', 'rateLimited'],
    ['Error POSTing to endpoint (HTTP 404)', 'notFound'],
    ['getaddrinfo ENOTFOUND api.example.com', 'unreachable'],
    ['connect ECONNREFUSED 127.0.0.1:3000', 'refused'],
    ['Request timed out after 60000ms', 'timedOut'],
    ['unable to verify the first certificate', 'certificate'],
    ['spawn npx ENOENT', 'commandMissing'],
    ['HTTP 502 Bad Gateway', 'serverProblem'],
    // The proxy's refusal read as "Your account does not have access to this server"
    ['Proxy refused to open a tunnel: 403 Forbidden', 'blockedByPolicy'],
    ['Streamable HTTP error: Error POSTing to endpoint: Blocked by the Nexgile sandbox network policy: this host is not on the allow-list.', 'blockedByPolicy'],
    // An allowed name that leads into the workspace's own network read as "Your account does not have access"
    ['Error POSTing to endpoint: Blocked by the Nexgile network policy: desk.example.test resolves to an address that may not be reached (private_address).', 'blockedByPolicy'],
    // Nobody at the address read as "This server ran into a problem on its own side"
    ['Proxy refused to open a tunnel: 502 Bad Gateway', 'unreachable'],
    // What the agent's source test keeps for the row: it read as "Could not connect to this server", with no advice
    ["The organisation's network does not allow localhost:4791", 'blockedByPolicy'],
    ["The organisation's network does not allow mcp.example.test", 'blockedByPolicy'],
    ['MCP error -32000: Connection closed', 'stopped'],
    ['MCP error -32000: Connection closed\nnpm error 404 Not Found - GET https://registry.npmjs.org/x', 'stopped'],
    ['MCP error -32000: Connection closed (spawn npx ENOENT)', 'commandMissing'],
    // The cloud's sandbox starts the program, so its own words say that it is not there
    ['MCP error -32000: Connection closed\n[nexgile sandbox] spawn no-such-program ENOENT', 'commandMissing'],
    ['MCP error -32000: Connection closed\nError: spawn git ENOENT', 'stopped'],
    // The test of a local server: a missing command read as "This server's address could not be found. Check the URL",
    // and the rest as raw text without any sentence
    ['Command not found: "no-such-program". Install the required dependency and try again.', 'commandMissing'],
    ['Permission denied running "/srv/desk". Check file permissions.', 'commandMissing'],
    ["MCP initialize failed: MCP error -32000: Connection closed. Check that the server speaks newline-delimited JSON-RPC (MCP stdio spec) on stdout, not LSP-style Content-Length framing.\nstderr (tail):\ncode: 'MODULE_NOT_FOUND' 404", 'stopped'],
    ['MCP initialize not acknowledged within 15000ms of stderr silence. Check that the server speaks newline-delimited JSON-RPC (MCP stdio spec) on stdout, not LSP-style Content-Length framing.', 'timedOut'],
    ['MCP server hit the 60000ms connect ceiling without completing the `initialize` handshake. Check that the command actually launches an MCP server (not just a package installer or build step).', 'timedOut'],
    ['tools/list did not respond within 5000ms.\nstderr (tail):\n401', 'timedOut'],
  ])('maps %j to %j', (raw, key) => {
    expect(summariseServerError(raw)?.key).toBe(key as never)
  })

  it('prefers the authentication cause when a body carries both', () => {
    // A 401 body routinely contains the word "error", and DNS failures mention ports; the
    // most actionable cause has to win.
    const raw = 'HTTP 401 {"error":"invalid_token","error_description":"timeout not found"}'
    expect(summariseServerError(raw)?.key).toBe('unauthorized')
  })

  it('still gives a plain sentence for a failure it does not recognise', () => {
    const summary = summariseServerError('something went sideways')
    expect(summary?.key).toBe('unknown')
    expect(summary?.detail).toBe('something went sideways')
  })

  it('reads the OpenCode wordings', () => {
    // Bun's missing command is not an address that could not be found
    expect(summariseServerError('Executable not found in $PATH: "team-db-missing"')?.key).toBe('commandMissing')
    // Electron (Node) words it the reference's way
    expect(summariseServerError('spawn team-db-missing ENOENT')?.key).toBe('commandMissing')
    // The page's own refusal for an OAuth or bearer server without a credential
    expect(summariseServerError(MCP_AUTH_REQUIRED_ERROR)?.key).toBe('unauthorized')
  })

  it('MCP-06-11: an unreachable host and Bun\'s refused connection get their own sentence', () => {
    expect(summariseServerError('connect EHOSTUNREACH 10.255.255.1:443')?.key).toBe('unreachable')
    expect(summariseServerError('connect ENETUNREACH 10.0.0.1:443')?.key).toBe('unreachable')
    expect(summariseServerError('No route to host')?.key).toBe('unreachable')
    expect(summariseServerError('Unable to connect. Is the computer able to access the url?')?.key).toBe('refused')
    expect(summariseServerError('ConnectionRefused: fetch failed')?.key).toBe('refused')
  })
})

describe('isSignInError', () => {
  it('offers sign-in only for a 401-shaped failure', () => {
    expect(isSignInError('Error POSTing to endpoint (HTTP 401): {"error":"invalid_token"}')).toBe(true)
    expect(isSignInError('Streamable HTTP error: Unauthorized')).toBe(true)
    expect(isSignInError(MCP_AUTH_REQUIRED_ERROR)).toBe(true)
    // A token saved with a letter no header can hold (#1116): without Authenticate there was no way to enter another
    expect(isSignInError("Header 'Authorization' has invalid value")).toBe(true)
    expect(isSignInError('spawn npx ENOENT')).toBe(false)
    expect(isSignInError('HTTP 403 Forbidden')).toBe(false)
    expect(isSignInError(undefined)).toBe(false)
  })
})
