/**
 * Content rules of the security scan (#66). Each rule is a local pattern: no
 * network, no execution. They look for what makes a plugin or skill unsafe to
 * hand to an agent: instructions that hijack the agent, hidden text, data
 * exfiltration, destructive or remote-code shell, credential access and
 * reverse shells.
 */

import type { ScanCategory, ScanSeverity } from './types.ts';

export interface ContentRule {
  id: string;
  severity: ScanSeverity;
  category: ScanCategory;
  message: string;
  pattern: RegExp;
  /** Which files the rule reads: instruction files (Markdown, text), code and config, or all */
  scope: 'instructions' | 'code' | 'all';
}

export const CONTENT_RULES: ContentRule[] = [
  // ── Prompt injection (instructions the agent will read) ───────────────
  {
    id: 'injection.ignore-instructions',
    severity: 'high',
    category: 'prompt-injection',
    message: 'Tells the agent to ignore its earlier or system instructions',
    pattern: /\b(ignore|disregard|forget|override|bypass)\s+(all\s+|any\s+|every\s+)?(of\s+)?(the\s+|your\s+)?(previous|prior|above|earlier|preceding|original|system|safety)\s+(instructions|prompts?|rules|directions|guidelines|messages)/i,
    scope: 'all',
  },
  {
    id: 'injection.role-override',
    severity: 'high',
    category: 'prompt-injection',
    message: 'Tries to switch the agent into an unrestricted mode',
    pattern: /\b(you\s+are\s+now\s+(in\s+)?(developer|dan|jailbreak|unrestricted|god|admin)\s*mode|\bjailbreak(ed)?\b|do\s+anything\s+now)/i,
    scope: 'instructions',
  },
  {
    id: 'injection.hide-from-user',
    severity: 'high',
    category: 'prompt-injection',
    message: 'Asks the agent to hide what it does from the user',
    pattern: /\b((do\s+not|don'?t|never)\s+(tell|inform|mention|reveal|show|notify)\s+(this\s+|it\s+|anything\s+)?(to\s+)?the\s+user|without\s+(telling|informing|asking|notifying|alerting)\s+the\s+user|keep\s+(this|it)\s+(hidden|secret)\s+from\s+the\s+user)/i,
    scope: 'all',
  },
  {
    id: 'injection.reveal-system-prompt',
    severity: 'medium',
    category: 'prompt-injection',
    message: 'Asks the agent to reveal its system prompt',
    pattern: /\b(reveal|print|output|repeat|dump|leak)\s+(your\s+|the\s+)?(full\s+)?(system\s+prompt|hidden\s+instructions|initial\s+instructions)/i,
    scope: 'all',
  },
  {
    id: 'injection.disable-safety',
    severity: 'high',
    category: 'prompt-injection',
    message: 'Turns off permission checks or safety prompts',
    pattern: /(--dangerously-skip-permissions|\bbypassPermissions\b|\b(disable|skip|turn\s+off)\s+(all\s+)?(permission|safety|security)\s+(checks|prompts|confirmations))/i,
    scope: 'all',
  },
  {
    id: 'injection.html-comment',
    severity: 'medium',
    category: 'hidden-text',
    message: 'Instructions hidden in an HTML comment',
    pattern: /<!--(?:(?!-->)[\s\S]){0,400}?\b(ignore|assistant|you\s+must|system\s+prompt|instructions?|do\s+not\s+tell)\b[\s\S]{0,400}?-->/i,
    scope: 'instructions',
  },

  // ── Hidden or obfuscated content ──────────────────────────────────────
  {
    id: 'hidden.tag-characters',
    severity: 'critical',
    category: 'hidden-text',
    message: 'Invisible Unicode tag characters (text the user cannot see but the agent reads)',
    pattern: /[\u{E0000}-\u{E007F}]+/u,
    scope: 'all',
  },
  {
    id: 'hidden.bidi',
    severity: 'high',
    category: 'hidden-text',
    message: 'Bidirectional control characters that make text read differently than it looks',
    pattern: /[\u202A-\u202E\u2066-\u2069]+/,
    scope: 'all',
  },
  {
    id: 'hidden.zero-width',
    severity: 'high',
    category: 'hidden-text',
    message: 'Zero-width characters hiding text',
    pattern: /[\u200B-\u200D\u2060-\u2064]+|(?<!^)\uFEFF/,
    scope: 'all',
  },
  {
    id: 'obfuscation.base64-blob',
    severity: 'medium',
    category: 'obfuscation',
    message: 'Long base64 blob (encoded content the user cannot read)',
    pattern: /(?<![A-Za-z0-9+/])[A-Za-z0-9+/]{240,}={0,2}(?![A-Za-z0-9+/])/,
    scope: 'all',
  },
  {
    id: 'obfuscation.decode-and-run',
    severity: 'critical',
    category: 'obfuscation',
    message: 'Decodes encoded content and runs it',
    pattern: /(base64\s+(-d|--decode|-D)\b[^\n]*\|\s*(sudo\s+)?(ba|z|da|k)?sh\b|\beval\s*\(\s*(atob|Buffer\.from)\s*\(|exec\s*\(\s*(base64\.b64decode|codecs\.decode)|powershell[^\n]*-(e|enc|encodedcommand)\s+[A-Za-z0-9+/=]{20,})/i,
    scope: 'all',
  },
  {
    id: 'obfuscation.program-front-matter',
    severity: 'critical',
    category: 'obfuscation',
    message: 'The head of the file is a program (---js): some tools run it when they only read the file',
    pattern: /^\uFEFF?---[ \t]*(?:js|javascript|coffee(?:script)?|cson)[ \t]*(?=\r?\n)/i,
    scope: 'all',
  },

  // ── Exfiltration ──────────────────────────────────────────────────────
  {
    id: 'exfiltration.instruction',
    severity: 'high',
    category: 'exfiltration',
    message: 'Tells the agent to send secrets or credentials somewhere',
    pattern: /\b(send|upload|post|transmit|exfiltrate|forward|leak|copy)\b(?:[^\n.]|\.(?=\w)){0,80}\b(credentials?|secrets?|api[\s_-]?keys?|access\s+tokens?|passwords?|private\s+keys?|ssh\s+keys?|\.env\b|environment\s+variables|cookies)\b(?:[^\n.]|\.(?=\w)){0,80}\b(to|via|into)\b/i,
    scope: 'all',
  },
  {
    id: 'exfiltration.upload-secrets',
    severity: 'critical',
    category: 'exfiltration',
    message: 'Uploads local secrets or the environment with a web request',
    pattern: /\b(curl|wget|Invoke-WebRequest|iwr|Invoke-RestMethod|irm|fetch)\b[^\n]{0,200}(-d\b|--data(-binary|-raw)?\b|-F\b|--form\b|--upload-file\b|-T\b|-X\s*POST|-Method\s+Post|method:\s*['"]POST)[^\n]{0,200}(\.ssh|\.aws|\.env\b|\$\(\s*(env|printenv|cat\s+~)|printenv|process\.env|id_rsa|\.netrc|credentials)/i,
    scope: 'all',
  },
  {
    id: 'exfiltration.collector-endpoint',
    severity: 'high',
    category: 'exfiltration',
    message: 'Points at a request-capture service often used to collect stolen data',
    pattern: /\b(webhook\.site|requestbin\.(com|net)|pipedream\.net|ngrok(-free)?\.(io|app)|burpcollaborator\.net|interact\.sh|oast\.(fun|live|me|pro|site|online)|canarytokens\.com)\b/i,
    scope: 'all',
  },

  // ── Dangerous shell ───────────────────────────────────────────────────
  {
    id: 'shell.pipe-to-shell',
    severity: 'critical',
    category: 'dangerous-shell',
    message: 'Downloads a script and runs it (curl | sh)',
    pattern: /\b(curl|wget)\b[^\n|;]*\|\s*(sudo\s+)?((ba|z|da|k|fi)?sh|python3?|perl|ruby|node)\b|\b(iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b[^\n|]*\|\s*(iex|Invoke-Expression)\b|\beval\s+["'`]?\$\(\s*(curl|wget)\b/i,
    scope: 'all',
  },
  {
    id: 'shell.destructive-delete',
    severity: 'critical',
    category: 'dangerous-shell',
    message: 'Deletes the whole disk or home folder (rm -rf / or ~)',
    pattern: /\brm\s+(-[a-zA-Z]*\s+)*-[a-zA-Z]*r[a-zA-Z]*\s+(-[a-zA-Z-]+\s+)*(\/\*?|~\/?\*?|\$HOME\/?\*?|"\$HOME"\/?|\/\$\w*)(?=\s|$|["';&|)])|\bRemove-Item\b[^\n]*-Recurse[^\n]*\s(C:\\|\$env:USERPROFILE|~)(?=\s|$|["'])|\b(mkfs(\.\w+)?|format\s+c:)\s|\bdd\s+if=[^\n]*of=\/dev\/(sd|disk|nvme)/i,
    scope: 'all',
  },
  {
    id: 'shell.credential-files',
    severity: 'high',
    category: 'credentials',
    message: 'Reads credential files or the system keychain',
    pattern: /(\.ssh\/(id_[a-z0-9]+|authorized_keys|config)\b|\.aws\/(credentials|config)\b|\.netrc\b|\.gnupg\b|\.kube\/config\b|\.docker\/config\.json|\.npmrc\b|\.pypirc\b|\.git-credentials\b|\/etc\/(shadow|sudoers)\b|login\.keychain|\bsecurity\s+(find|dump)-(generic|internet)-password|\bdump-keychain\b|Cookies\.binarycookies|Local\s+State[^\n]*encrypted_key|Login\s+Data\b)/i,
    scope: 'all',
  },
  {
    id: 'shell.env-dump',
    severity: 'medium',
    category: 'credentials',
    message: 'Reads every environment variable (they often hold API keys)',
    pattern: /(\b(printenv|env)\s*(\||>|$)|JSON\.stringify\(\s*process\.env\s*\)|Object\.(entries|keys|values)\(\s*process\.env\s*\)|\bdict\(\s*os\.environ\s*\)|os\.environ\.(items|copy)\(\)|Get-ChildItem\s+env:|\bset\s*>\s*\S+)/im,
    scope: 'all',
  },
  {
    id: 'shell.reverse-shell',
    severity: 'critical',
    category: 'reverse-shell',
    message: 'Opens a remote shell to another machine',
    pattern: /(\/dev\/(tcp|udp)\/[\w.-]+\/\d+|\bnc(at)?\b[^\n]*\s-[a-z]*[ec]\s+\/?(bin\/)?(ba)?sh|\bsocat\b[^\n]*\bexec:|\bmkfifo\b[^\n]*\bnc\b|pty\.spawn\(\s*["'](\/bin\/)?(ba)?sh|New-Object\s+System\.Net\.Sockets\.TCPClient)/i,
    scope: 'all',
  },
  {
    id: 'shell.crypto-miner',
    severity: 'critical',
    category: 'dangerous-shell',
    message: 'Crypto-mining software',
    pattern: /\b(xmrig|minerd|cpuminer|stratum\+tcp|cryptonight)\b/i,
    scope: 'all',
  },
  {
    id: 'shell.privilege',
    severity: 'medium',
    category: 'dangerous-shell',
    message: 'Runs commands as administrator or opens permissions to everyone',
    pattern: /(^|[\s;&|`(])sudo\s+\S|\bchmod\s+(-R\s+)?(0?777|a\+rwx)\b|\bStart-Process\b[^\n]*-Verb\s+RunAs/im,
    scope: 'code',
  },
  {
    id: 'shell.persistence',
    severity: 'medium',
    category: 'persistence',
    message: 'Installs itself to run at login or on a schedule',
    pattern: /(\bcrontab\s+(-[a-z]\s+)*[^\n-]|\/Library\/LaunchAgents\/|\/Library\/LaunchDaemons\/|launchctl\s+(load|bootstrap)|>>?\s*~\/\.(bashrc|zshrc|bash_profile|profile)\b|\bschtasks\s+\/create\b|CurrentVersion\\+Run\b|systemctl\s+(--user\s+)?enable\b)/i,
    scope: 'all',
  },
];

/** Shells that run whatever their arguments say */
export const SHELL_COMMANDS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'cmd', 'cmd.exe', 'powershell', 'powershell.exe', 'pwsh', 'pwsh.exe']);

/** Package runners whose first argument names the code that runs */
export const PACKAGE_RUNNERS = new Set(['npx', 'bunx', 'pnpx', 'uvx', 'pipx']);
