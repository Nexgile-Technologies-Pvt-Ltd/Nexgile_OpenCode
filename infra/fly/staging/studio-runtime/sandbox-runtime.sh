#!/bin/bash
# The Runtime's own command line (docs/agents/runtime.md, "Commands"), as the Runtime's user and with its settings.
# For an operator, from outside:
#
#   fly ssh console -a nexgile-staging-studio-runtime -C "sandbox-runtime studio status"
#   fly ssh console -a nexgile-staging-studio-runtime -C "sandbox-runtime try-models"
#   fly ssh console -a nexgile-staging-studio-runtime -C "sandbox-runtime stops list"
set -euo pipefail
. /usr/local/lib/nexgile-sandbox/env.sh
cd /var/lib/nexgile-agents
exec gosu 10001:10001 nexgile-agent-runtime "$@"
