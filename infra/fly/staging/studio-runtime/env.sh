# Sourced by start.sh and by sandbox-runtime: what the Runtime's settings (runtime.yaml) read from the environment
# that is no secret of the app itself. The database is in this Machine, so its two addresses are made here from the
# two passwords, which are secrets of the app.
: "${AGENTS_OWNER_PASSWORD:?the secret AGENTS_OWNER_PASSWORD is not set}"
: "${AGENTS_PROGRAM_PASSWORD:?the secret AGENTS_PROGRAM_PASSWORD is not set}"
: "${AGENTS_ENCRYPTION_KEY:?the secret AGENTS_ENCRYPTION_KEY is not set}"
export AGENTS_DATABASE_URL="postgres://agents_program:${AGENTS_PROGRAM_PASSWORD}@127.0.0.1:5432/nexgile_agents"
export AGENTS_DATABASE_OWNER_URL="postgres://agents_owner:${AGENTS_OWNER_PASSWORD}@127.0.0.1:5432/nexgile_agents"
# the made-up key of the made-up finance system (infra/dev/fake-business/ledgerly.ts): it opens nothing real
export LEDGERLY_KEY="made-up-ledgerly-key"
export NEXGILE_AGENTS_SETTINGS=/etc/nexgile-agents/runtime.yaml
export HOME=/var/lib/nexgile-agents
