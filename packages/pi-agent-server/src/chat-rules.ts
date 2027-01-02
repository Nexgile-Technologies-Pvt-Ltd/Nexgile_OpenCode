/**
 * CTL-6: what this process holds itself of the sets of rules of its chat (docs/cloud/rule-sets.md), because commands and fetched pages start here: which
 * addresses they reach, and which secrets that the process started with a command does not get any more. The program that knows the rules says it before the
 * first command and at each change (`set_rules`); its own checks before each call hold the rest.
 */
import type { BashOperations } from '@earendil-works/pi-coding-agent';
import { hostAllowedByRules, NO_RULES, type ProcessRules, type RulesInForce, saidBy } from '../../shared/src/rule-sets/in-force.ts';

let now: ProcessRules = { ...NO_RULES, without: [] };

export function setChatRules(rules: ProcessRules): void {
  now = rules;
}

/** For the proxy of the sandbox, which asks at each connection. */
export const chatRules = (): RulesInForce => now;

/** Why an address that a fetched page leads to is not followed, or undefined. Null while no set says anything of addresses. `told` hears of each host (LST-3). */
export const refusedAddress = (told: (host: string) => void = () => {}): ((url: URL) => string | undefined) | null => (now.rules.network ? (url) => {
  if (hostAllowedByRules(now.rules, url.hostname, Number(url.port) || (url.protocol === 'http:' ? 80 : 443))) return undefined;
  told(url.hostname);
  return `it leads to ${url.host}, an address that the rules of this chat do not allow${saidBy(now, 'network')}`;
} : null);

/** Commands begin without the secrets that the rules took away. */
export function withoutTakenAway(operations: BashOperations): BashOperations {
  return {
    exec: (command, cwd, options) => {
      if (now.without.length === 0) return operations.exec(command, cwd, options);
      const env = { ...(options.env ?? process.env) };
      for (const name of now.without) delete env[name];
      return operations.exec(command, cwd, { ...options, env });
    },
  };
}
