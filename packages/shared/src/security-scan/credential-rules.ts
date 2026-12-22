/**
 * The credential rules of the project code scan (`code-scan.ts`), on their own so that code that runs in a browser can
 * read them too (`artifacts/secret-patterns.ts`). Pure.
 */
import type { CodeRule } from './code-scan.ts';

export const CREDENTIAL_CODE_RULES: readonly CodeRule[] = [
  { id: 'secret.aws-access-key', severity: 'critical', message: 'AWS access key in the code', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { id: 'secret.private-key', severity: 'critical', message: 'Private key in the code', pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/ },
  { id: 'secret.api-token', severity: 'high', message: 'API token in the code', pattern: /\b(?:sk-(?:ant-|proj-)?[A-Za-z0-9_-]{24,}|[sr]k_live_[0-9A-Za-z]{20,}|gh[pousr]_[A-Za-z0-9]{36,}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35})\b/ },
  { id: 'secret.hardcoded-password', severity: 'medium', message: 'Hard-coded password or secret', pattern: /\b(?:password|passwd|pwd|secret|api_?key|access_?token|auth_?token)\s*[:=]\s*['"][^'"\s$<{]{6,}['"]/i },
];
