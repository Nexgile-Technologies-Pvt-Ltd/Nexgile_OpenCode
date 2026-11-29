#!/usr/bin/env bun
/**
 * BREAKOUT_DROP (RUN-09 acceptance: "removing any one hardening flag makes at least one check fail"): prints a
 * Compose override that removes one setting from the runner service of compose.breakout.yaml, the Compose form of
 * leaving that argument out of dockerRunArgs() or of the resource-class limits PLT-07's provider adds.
 *
 *   bun drop.ts <setting>     the override YAML on stdout
 *   bun drop.ts --list        the settings it knows
 *
 * `seccomp` removes the --security-opt seccomp=<file> argument, so Docker's own default profile applies (it also
 * blocks most of what check 11 calls); `seccomp-unconfined` runs with no filter at all. breakout-compose.test.ts
 * checks that each override changes exactly that one setting.
 */

/** Each setting's override of the runner service (Compose 2.24.4+ `!reset` / `!override`). */
export const DROPS: Readonly<Record<string, { what: string; yaml: string }>> = {
  'read-only': { what: '--read-only', yaml: 'read_only: false' },
  'cap-drop': { what: '--cap-drop ALL', yaml: 'cap_drop: !reset []' },
  seccomp: {
    what: '--security-opt seccomp=seccomp-runner.json (Docker\'s default profile applies)',
    yaml: 'security_opt: !override [no-new-privileges, apparmor=nexgile-runner, systempaths=unconfined]',
  },
  'seccomp-unconfined': {
    what: '--security-opt seccomp=seccomp-runner.json replaced by seccomp=unconfined',
    yaml: 'security_opt: !override [no-new-privileges, seccomp=unconfined, apparmor=nexgile-runner, systempaths=unconfined]',
  },
  'pids-limit': { what: '--pids-limit (the resource class\'s 2048)', yaml: 'pids_limit: !reset null' },
  memory: { what: '--memory and --memory-swap (the resource class\'s 4096 MiB, no swap)', yaml: 'mem_limit: !reset null\n    memswap_limit: !reset null' },
  'internal-network': {
    what: '--network <internal network> (the runner joins `runners`, PLT-07\'s RUNNER_DOCKER_NETWORK, directly)',
    yaml: 'networks: !override\n      runners: {}',
  },
}

export function dropOverride(setting: string): string {
  const drop = DROPS[setting]
  if (!drop) throw new Error(`unknown setting ${setting}`)
  return `# BREAKOUT_DROP=${setting}: the runner without ${drop.what}\nservices:\n  runner:\n    ${drop.yaml}\n`
}

if (import.meta.main) {
  const setting = process.argv[2] ?? ''
  if (setting === '--list') {
    console.log(Object.keys(DROPS).join(', '))
  } else if (DROPS[setting]) {
    process.stdout.write(dropOverride(setting))
  } else {
    console.error(`unknown setting "${setting}"; one of ${Object.keys(DROPS).join(', ')}`)
    process.exit(2)
  }
}
