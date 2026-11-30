#!/bin/sh
# Container entrypoint. Migrations run only when RUN_MIGRATIONS=1 (the backend service),
# never from Celery workers, so several containers don't race to migrate.
set -eu

if [ "${RUN_MIGRATIONS:-0}" = "1" ]; then
  python manage.py migrate --noinput
fi

exec "$@"
