#!/bin/bash
# Says whether the three programs of the sandbox answer; ends with 1 when one does not. For an operator:
#
#   fly ssh console -a nexgile-staging-studio-runtime -C "sandbox-ready"
set -u
bad=0
if gosu postgres pg_isready -q -h /var/run/postgresql -p 5432; then
  echo "PostgreSQL: answers"
else
  echo "PostgreSQL: does not answer"; bad=1
fi
if (exec 3<> /dev/tcp/127.0.0.1/4151) 2> /dev/null; then
  echo "the made-up business systems: listen on 127.0.0.1:4151"
else
  echo "the made-up business systems: nothing listens on 127.0.0.1:4151"; bad=1
fi
# asked as the user of the made-up systems, with an empty environment: the question needs no secret
if answer=$(env -i PATH="$PATH" HOME=/tmp BUN_RUNTIME_TRANSPILER_CACHE_PATH=0 gosu 10002:10002 bun --no-env-file -e \
  'const r = await fetch("http://127.0.0.1:4150/health/ready"); console.log(await r.text()); process.exit(r.ok ? 0 : 1)' 2>&1); then
  echo "the Runtime: ready ${answer}"
else
  echo "the Runtime: not ready ${answer}"; bad=1
fi
exit "$bad"
