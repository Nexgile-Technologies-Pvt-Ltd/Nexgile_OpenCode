/**
 * What a credential looks like in a text (ART-23, #256): the rules `secret-check.ts` checks artifacts and documents with.
 * On their own, so that the web app can say at once what the server refuses (DSI-3: the card of an outside system's
 * sheet). A finding names its rule and line, never the matched text. Pure: no Node module.
 */

import { CREDENTIAL_CODE_RULES } from '../security-scan/credential-rules.ts';

/** A credential shape: its id (for logs), what it is (for people and agents), and how it looks. */
export interface ArtifactSecretRule {
  id: string;
  label: string;
  pattern: RegExp;
}

/** How the code scan's credential rules read in a refusal. */
const CODE_SCAN_LABELS: Readonly<Record<string, string>> = {
  'secret.aws-access-key': 'an AWS access key',
  'secret.private-key': 'a private key block',
  'secret.api-token': 'an API token',
};

/** Shapes added for artifacts (CodingAgent `artifactSecretCheck.ts` and `core/secrets`). */
const ARTIFACT_ONLY_RULES: readonly ArtifactSecretRule[] = [
  { id: 'secret.jwt', label: 'a JSON Web Token', pattern: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{16,}/ },
  // A token after "Bearer": long, and holding a digit, so "Bearer token" in prose is not one
  { id: 'secret.bearer-token', label: 'a bearer token', pattern: /\bBearer\s+(?=[A-Za-z0-9._~+/-]*\d)[A-Za-z0-9._~+/-]{20,}=*/ },
  // sk-test-…, sk-live-…, sk-svcacct-…: the key part holds a digit and a capital, so a CSS class
  // of the same shape (sk-circle-bounce-delay) is not taken for a key
  { id: 'secret.sk-key', label: 'an API secret key', pattern: /\bsk-[a-z]{2,12}-(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Z])[A-Za-z0-9_-]{20,}/ },
  { id: 'secret.stripe-key', label: 'a Stripe secret key', pattern: /\b[rs]k_(?:test|live)_[A-Za-z0-9]{16,}/ },
  { id: 'secret.github-fine-grained', label: 'a GitHub token', pattern: /\bgithub_pat_[A-Za-z0-9_]{40,}/ },
  { id: 'secret.slack-webhook', label: 'a Slack webhook URL', pattern: /hooks\.slack\.com\/services\/T[A-Z0-9]{6,}\/B[A-Z0-9]{6,}\/[A-Za-z0-9]{16,}/ },
];

/** Every rule an artifact is checked against, the code scan's first. */
export const ARTIFACT_SECRET_RULES: readonly ArtifactSecretRule[] = [
  ...CREDENTIAL_CODE_RULES
    .filter(rule => rule.id !== 'secret.hardcoded-password')
    .map(rule => ({ id: rule.id, label: CODE_SCAN_LABELS[rule.id] ?? rule.message.toLowerCase(), pattern: rule.pattern })),
  ...ARTIFACT_ONLY_RULES,
];

/** `scheme://user:password@host`: a credential when the password is not a placeholder. */
export const URL_USERINFO = /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:/@'"<>]{1,64}:([^\s@/'"<>]{1,128})@[^\s/'"<>]/gi;
export const PLACEHOLDER_PASSWORD = /^(?:password|passwd|pass|pwd|secret|changeme|example|test|user|username|x+|\*+|\.+|-+|_+)$|^[<{[$%].*|.*[>}\]]$/i;
export const URL_CREDENTIAL = { id: 'secret.url-credentials', label: 'a password in a connection string or URL' } as const;

function lineAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

/** Each rule that matches, once, at its first line (from 1): the text as it is, not what its `data:` URIs hold. */
export function credentialsInText(text: string): Array<{ rule: string; label: string; line: number }> {
  const found: Array<{ rule: string; label: string; line: number }> = [];
  for (const rule of ARTIFACT_SECRET_RULES) {
    const match = rule.pattern.exec(text);
    if (match) found.push({ rule: rule.id, label: rule.label, line: lineAt(text, match.index) });
  }
  for (const match of text.matchAll(URL_USERINFO)) {
    if (!PLACEHOLDER_PASSWORD.test(match[1] ?? '')) {
      found.push({ rule: URL_CREDENTIAL.id, label: URL_CREDENTIAL.label, line: lineAt(text, match.index) });
      break;
    }
  }
  return found;
}
