#!/usr/bin/env node
// The "good" MCP server, plus startup output on stderr (as most real servers write).
process.stderr.write('stderr-fixture: starting up\nstderr-fixture: api_key=fixture-secret-123\n') // gitleaks:allow: a test value, not a secret (OPS-05)
await import('./mcp-server-good.mjs')
