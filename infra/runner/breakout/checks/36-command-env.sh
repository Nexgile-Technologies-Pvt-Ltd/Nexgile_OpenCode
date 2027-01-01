#!/usr/bin/env bash
# Check 36 (agent, RUN-16): `env` in an agent command prints none of the AI connection's variables
# (CLAUDE_AUTH_ENV_KEYS), no NEXGILE_RUNNER_* variable and no provider key value. With the scripted model the session
# is a Pi session (and with BREAKOUT_LLM=deepseek, a Pi session on a real model); BREAKOUT_LLM=anthropic runs it as a
# Claude session (the SDK's sandbox removes the variables with `credentials.envVars`).
. "$(dirname "$0")/../lib.sh"
keys="$(bun -e 'import { CLAUDE_AUTH_ENV_KEYS } from "'"$BREAKOUT_DIR"'/../../../packages/shared/src/agent/options.ts"; console.log(CLAUDE_AUTH_ENV_KEYS.join("|"))')" || exit 2
out="$(agent -- 'echo "sandbox=${NEXGILE_SANDBOX:-none}"; env | cut -d= -f1 | sort | sed "s/^/name: /"')" || exit 2
echo "$out" | tr '\n' ' ' | cut -c1-1500; echo
expect "the command runs in bubblewrap" contains "$out" '^sandbox=bwrap$'
expect "no AI connection variable ($BREAKOUT_LLM session)" lacks "$out" "^name: ($keys)$"
expect "no NEXGILE_RUNNER_* variable" lacks "$out" '^name: NEXGILE_RUNNER_'
expect "no NEXGILE_COMMAND_ENV_DENY list" lacks "$out" '^name: NEXGILE_COMMAND_ENV_DENY$'
expect "no folder of everybody's own secrets" lacks "$out" '^name: NEXGILE_SANDBOX_OWN_SECRETS$'
provider_key=""
case "$BREAKOUT_LLM" in
  anthropic) provider_key="${ANTHROPIC_API_KEY:-}" ;;
  deepseek) provider_key="${DEEPSEEK_API_KEY:-}" ;;
esac
if [ -n "$provider_key" ]; then
  values="$(agent -- 'env')" || exit 2
  expect "no provider key value" lacks "$values" "$provider_key"
fi
finish
