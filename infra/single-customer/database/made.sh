#!/bin/sh
# The last step of the first start of PostgreSQL (`docker-entrypoint-initdb.d` of its image): the database is made. Without this file `start.sh` makes it again. It lies inside the
# database, so that every copy has it too.
touch "$PGDATA/made"
sync
