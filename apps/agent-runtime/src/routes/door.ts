/**
 * The open door (ADK-7): an agent that was built with another kit lists and calls the reads and actions of its area here. Each call takes
 * the way through the gateway, as the call of an agent of the Runtime does. docs/agents/open-door.md says what such an agent gets.
 */
import type { OutsideAgent } from '@nexgile/agent-runtime/open-door'
import type { Caller, KeyCaller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { route } from '../http/routes.ts'

/** The agent that a key of the role `agent` is for. The table lets nobody else in. */
function agentOf(caller: Caller): OutsideAgent {
  const { id, area, agent } = caller as KeyCaller
  if (!agent) throw new HttpError('forbidden', 'This access key names no agent.')
  return { areaId: area, package: agent.package, agentId: agent.agent, workflowId: agent.workflow, keyId: id }
}

export const doorRoutes = [
  route({
    id: 'door.mcp',
    method: 'POST',
    path: '/api/v1/door/mcp',
    who: { kind: 'outside_agent' },
    summary:
      'The open door, a server of the Model Context Protocol over Streamable HTTP for the versions 2026-07-28 and 2025-11-25, without a session. An agent of another kit lists its tools (`tools/list`) and calls them (`tools/call`). The header `Nexgile-Case` says which case its calls belong to. A key that sends more requests in a minute than the settings of its area allow (`doorRequestsPerMinute`, 300 without it) gets 429 with `retry-after`.',
    errors: ['too_many'],
    // a client of the protocol reads the words of an error only in this form: a wrong key, too many requests, a Runtime that ends
    errorsAs: 'json-rpc',
    answer: {
      own: 'A message of the Model Context Protocol: one JSON body, or for a client of the older version one event of a stream that ends at once.', type: ['application/json', 'text/event-stream'],
      // what the server of the protocol answers itself, before a tool is asked
      or: { 202: 'Nothing: the message was a notification, and a notification gets no answer', 400: 'An error of JSON-RPC: no message, a version of the protocol that nobody knows, or more than 100 messages in one', 406: 'An error of JSON-RPC: "accept" names neither JSON nor a stream', 413: 'An error of JSON-RPC: the message is too large', 415: 'An error of JSON-RPC: what was sent is not named as JSON' },
    },
    handle: async ({ runtime, request, caller }) => {
      // else the agent would get the answer of a program that is about to go
      if (runtime.stopping) throw new HttpError('unavailable', 'This Runtime ends. Ask again in a moment.', { headers: { 'retry-after': '1' } })
      return runtime.door.fetch(request, agentOf(caller))
    },
  }),
]
