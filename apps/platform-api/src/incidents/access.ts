/** The commands that an agent for alarms may be given (AUT-6): only what reads. The runner looks at each command again before it runs (packages/shared/src/agent/session-limits.ts). */
import { threadCommandNeverCovered } from '@nexgile/shared/threads/approvals'

/** Programs that run whatever they are given, a shell or a database alike: a beginning says nothing about the rest. */
const RUNS_ANYTHING = new Set([
  'sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'csh', 'tcsh', 'pwsh', 'powershell', 'cmd', 'env', 'sudo', 'su', 'doas', 'xargs', 'eval', 'exec', 'source', 'command', 'nohup', 'timeout', 'time', 'watch', 'parallel', 'ssh', 'script', 'expect',
  'psql', 'mysql', 'mariadb', 'mycli', 'pgcli', 'mongosh', 'mongo', 'redis-cli', 'valkey-cli', 'sqlite3', 'duckdb', 'sqlcmd', 'sqlplus', 'clickhouse', 'clickhouse-client', 'cqlsh', 'influx', 'snowsql', 'snow', 'bq',
  'python', 'python2', 'python3', 'node', 'nodejs', 'bun', 'bunx', 'deno', 'npm', 'npx', 'pnpm', 'yarn', 'perl', 'ruby', 'php', 'lua', 'osascript', 'awk', 'gawk', 'mawk', 'find', 'make', 'crontab', 'at', 'tmux', 'screen',
])
/** Programs that write, delete or send, also to any address that stands behind their name. */
const WRITES = new Set([
  'rm', 'rmdir', 'mv', 'cp', 'dd', 'tee', 'sed', 'install', 'ln', 'touch', 'mkdir', 'mkfs', 'truncate', 'shred', 'chmod', 'chown', 'chgrp', 'kill', 'killall', 'pkill', 'shutdown', 'reboot', 'halt', 'mount', 'umount', 'nc', 'ncat', 'netcat', 'socat', 'curl', 'wget', 'http', 'https', 'xh', 'curlie', 'aria2c', 'grpcurl', 'websocat', 'telnet', 'ftp',
  'sftp', 'scp', 'rsync', 'mail', 'sendmail', 'apt', 'apt-get', 'yum', 'dnf', 'apk', 'pip', 'pip3', 'brew', 'service', 'iptables', 'useradd', 'userdel', 'usermod', 'passwd',
])
/** What a program is told to do, in the words that the well-known tools use. */
const WRITING_WORDS = new Set([
  'delete', 'remove', 'rm', 'destroy', 'terminate', 'apply', 'create', 'replace', 'patch', 'edit', 'set', 'put', 'update', 'upgrade', 'install', 'uninstall', 'rollback', 'rollout', 'scale', 'autoscale', 'drain', 'cordon', 'uncordon', 'taint', 'exec', 'run', 'attach', 'cp',
  'deploy', 'publish', 'push', 'commit', 'merge', 'reset', 'restart', 'stop', 'start', 'kill', 'drop', 'truncate', 'insert', 'write', 'import', 'restore', 'promote', 'port-forward', 'proxy', 'login', 'ssh', 'invoke', 'send', 'mv',
])

/** Why this is no beginning of a command that only reads; null: it is one. */
export function readCommandProblem(command: string): string | null {
  const words = command.split(' ')
  const program = words[0]!.split('/').at(-1)!.toLowerCase()
  if (words.length < 2) return 'needs at least two words, the program and what it reads, such as "kubectl logs"'
  if (RUNS_ANYTHING.has(program) || /^python\d/.test(program)) return `begins with ${program}, which runs whatever it is given`
  if (WRITES.has(program)) return `begins with ${program}, which does more than read`
  if (words[0]!.includes('=')) return 'must begin with the name of a program'
  if (threadCommandNeverCovered(words)) return 'does more than read'
  const writing = words.slice(1).find((word) => WRITING_WORDS.has(word.toLowerCase()))
  return writing ? `holds the word ${writing}, which does more than read` : null
}
