/**
 * A2A between agents of several companies (BAS-3, #1982): the agent of Partner Freight, which ours can ask (`a2a/agent.ts`), and the
 * assistant of another platform, which asks ours (`a2a/caller.ts`).
 */
import { createAgent } from './a2a/agent.ts'
import { createCaller, CALLER_HOST } from './a2a/caller.ts'
import { ELSEWHERE_HOST, FREIGHT_HOST } from './a2a/card.ts'
import { OLD_SPEC } from './a2a/old.ts'
import { SPEC } from './a2a/protocol.ts'
import { bearerOf, type AppService, type Around } from './core.ts'
import type { SignInService } from './oauth.ts'

const at = (place: string) => `${SPEC}#${place}`

export function createA2a(around: Around): AppService {
  const agent = createAgent(around)
  const caller = createCaller(around)
  return {
    name: 'a2a',
    label: 'A2A: the agent of another company, and an assistant that asks ours',
    hosts: [FREIGHT_HOST, ELSEWHERE_HOST, CALLER_HOST],
    leadsTo: FREIGHT_HOST,
    handle: call => (call.host === CALLER_HOST ? caller.handle(call) : agent.handle(call)),
    failure(kind, call, retryAfter) {
      if (kind === 'token_ended') {
        around.service<SignInService>('sign_in').grants.end(bearerOf(call.headers.authorization))
        return agent.refuse(call, 'INVALID_REQUEST', 401, 'the token ended', { 'www-authenticate': 'Bearer error="invalid_token", error_description="The token ended"' })
      }
      return kind === 'limit_429' ? agent.refuse(call, 'INTERNAL', 429, 'too many calls', { 'retry-after': String(retryAfter) }) : agent.refuse(call, 'INTERNAL', 500, 'this failed (ordered)')
    },
    state: () => ({ agent: agent.state(), caller: caller.state() }),
    begin: start => agent.begin(start),
    signIns: () => ({ agent: agent.signIns(), caller: caller.signIns() }),
    messages: () => [...agent.messages(), ...caller.messages()].sort((a, b) => a.at.localeCompare(b.at)),
    guide: {
      follows: [SPEC, 'https://raw.githubusercontent.com/a2aproject/A2A/v1.0.1/specification/a2a.proto', OLD_SPEC, 'https://datatracker.ietf.org/doc/html/rfc8785', 'https://datatracker.ietf.org/doc/html/rfc7515', 'https://www.jsonrpc.org/specification'],
      read: '2026-12-28',
      notPlayed: [
        'gRPC',
        'version 0.3 over HTTP (only over JSON-RPC, which every agent of 0.3 has), and a signature on its card',
        'a sign-in with a certificate (mTLS), with a password or with OpenID Connect',
        'a call back that is signed with a key: the document knows only the credentials that the app gave',
        'names of fields in the form of the proto, such as history_length, which some agents take too: the document asks for historyLength',
        'an answer with understanding: the agent looks for a number of five digits, a day such as 2027-01-15, and a few words in English and German',
      ],
      refusals: [
        { what: 'A call without a sign-in, or with one that is wrong or ended', answer: '401 with WWW-Authenticate; 403 without the right agents.ask', document: at('74-server-authentication-responsibilities') },
        { what: 'A call without A2A-Version (that is version 0.3), or with a version that the address does not speak', answer: '-32009, 400 VERSION_NOT_SUPPORTED', document: at('362-server-responsibilities') },
        { what: 'A call that does not name an extension that the card requires', answer: '-32008, 400 EXTENSION_SUPPORT_REQUIRED', document: at('334-capability-validation') },
        { what: 'A body that is no JSON, no request, or for a method that is not there', answer: '-32700, -32600, -32601; 400 or 404', document: at('95-error-handling') },
        { what: 'A field that is missing, empty or of the wrong kind; a state or a role that is not in capitals', answer: '-32602, 400 with fieldViolations', document: at('57-field-presence-and-optionality') },
        { what: 'The task of another app, or none', answer: '-32001, 404 TASK_NOT_FOUND', document: at('131-data-access-and-authorization-scoping') },
        { what: 'A contextId that the app made up, or that is not the one of the task', answer: '-32602, 400', document: at('341-context-identifier-semantics') },
        { what: 'A message to a task that is over, or a line on it', answer: '-32004, 400 UNSUPPORTED_OPERATION', document: at('311-send-message') },
        { what: 'Breaking off a task that is over', answer: '-32002, 400 TASK_NOT_CANCELABLE', document: at('315-cancel-task') },
        { what: 'A part of a kind that the card does not name', answer: '-32005, 400 CONTENT_TYPE_NOT_SUPPORTED', document: at('332-error-handling') },
        { what: 'Calls back when the card says no', answer: '-32003, 400 PUSH_NOTIFICATION_NOT_SUPPORTED', document: at('334-capability-validation') },
        { what: 'A line, or the longer card, when the card says no', answer: '-32004, 400 UNSUPPORTED_OPERATION', document: at('334-capability-validation') },
        { what: 'The longer card when the card says yes and there is none', answer: '-32007, 400 EXTENDED_AGENT_CARD_NOT_CONFIGURED', document: at('3111-get-extended-agent-card') },
        { what: 'An address for calls back that is not on this machine', answer: '-32602, 400', document: at('132-push-notification-security') },
        { what: 'The assistant: a call back without the credentials that it gave', answer: '401', document: at('433-push-notification-payload') },
      ],
    },
    commands: { ...agent.commands, ...caller.commands },
    reset() {
      agent.reset()
      caller.reset()
    },
  }
}
