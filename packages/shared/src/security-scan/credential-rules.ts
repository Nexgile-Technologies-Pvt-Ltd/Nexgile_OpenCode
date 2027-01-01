/**
 * The credential rules of the project code scan (`code-scan.ts`), on their own so that code that runs in a browser can
 * read them too (`artifacts/secret-patterns.ts`). Pure.
 */
import type { CodeRule } from './code-scan.ts';

export const CREDENTIAL_CODE_RULES: readonly CodeRule[] = [
  { id: 'secret.aws-access-key', severity: 'critical', message: 'AWS access key in the code', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  // The secret half has no shape of its own, so its name must stand before it; Amazon's own sample is no secret
  { id: 'secret.aws-secret-key', severity: 'critical', message: 'AWS secret access key in the code', pattern: /\baws_?secret_?(?:access_?)?key["']?\s*[:=]\s*["']?(?=[A-Za-z0-9/+]{0,39}\d)(?![A-Za-z0-9/+]{0,39}EXAMPLE)[A-Za-z0-9/+]{40}(?![A-Za-z0-9/+=])/i },
  // The shortest key there is (Ed25519) has 64 letters: a whole block with fewer than 40 is an example, as an API's documentation holds
  { id: 'secret.private-key', severity: 'critical', message: 'Private key in the code', pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----(?!(?:(?:\\[nrt]|\\(?![nrt])|[^-\\A-Za-z0-9+/=]){0,200}[A-Za-z0-9+/=]){0,39}(?:\\[nrt]|\\(?![nrt])|[^-\\A-Za-z0-9+/=]){0,200}-----END )/ },
  { id: 'secret.api-token', severity: 'high', message: 'API token in the code', pattern: /\b(?:sk-(?:ant-|proj-)?[A-Za-z0-9_-]{24,}|[sr]k_live_[0-9A-Za-z]{20,}|gh[pousr]_[A-Za-z0-9]{36,}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35})\b/ },
  { id: 'secret.hardcoded-password', severity: 'medium', message: 'Hard-coded password or secret', pattern: /\b(?:password|passwd|pwd|secret|api_?key|access_?token|auth_?token)\s*[:=]\s*['"][^'"\s$<{]{6,}['"]/i },
];
