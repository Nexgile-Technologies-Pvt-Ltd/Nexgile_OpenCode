#!/bin/sh
# Before each start of a version: the four logins of the platform (infra/db/bootstrap-roles.sql, which pack.ts puts beside this file), each with the password that stands in
# secrets/. It changes nothing when they are right, and repairs a first start that ended half way and a database that came back from a copy of another installation.
# `log_statement` is off for these sessions, so that no password comes into a log.
set -eu
export PGHOST=db PGUSER=cowork PGDATABASE=nexgile PGSSLMODE=verify-full PGSSLROOTCERT=/run/secrets/authorities PGOPTIONS='-c log_statement=none -c log_min_error_statement=panic'
PGPASSWORD=$(cat /run/secrets/database-admin)
export PGPASSWORD
psql -v ON_ERROR_STOP=1 -qX -f /cowork/bootstrap-roles.sql > /dev/null
while IFS=: read -r login password; do
  # over the standard input, where no list of processes shows it
  printf "alter role nexgile_%s password '%s';\n" "$login" "$password" | psql -v ON_ERROR_STOP=1 -qX
done < /run/secrets/database-logins
echo 'The logins of the database are there.'
