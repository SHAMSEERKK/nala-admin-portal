#!/bin/sh
# Runs once, when the Postgres data volume is first created (docker-entrypoint-initdb.d).
# Creates the least-privilege application role described in docs/architecture/database.md §5:
#   POSTGRES_USER  (rms_owner) owns the database and runs migrations in production
#   APP_DB_USER    (rms_app)   used by Django at runtime
# For local development the backend connects as rms_app with schema CREATE rights, so that
# `manage.py migrate` works without a second set of credentials.
set -eu

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-SQL
  CREATE ROLE ${APP_DB_USER} LOGIN PASSWORD '${APP_DB_PASSWORD}';
  GRANT CONNECT ON DATABASE ${POSTGRES_DB} TO ${APP_DB_USER};
  GRANT USAGE, CREATE ON SCHEMA public TO ${APP_DB_USER};

  -- Extensions need elevated rights, so the owner creates them up front.
  CREATE EXTENSION IF NOT EXISTS btree_gist;
  CREATE EXTENSION IF NOT EXISTS citext;
  CREATE EXTENSION IF NOT EXISTS pgcrypto;
  CREATE EXTENSION IF NOT EXISTS pg_trgm;

  -- Separate database for pytest; pytest-django creates/drops test_<name> itself,
  -- so the app role needs CREATEDB in development only.
  ALTER ROLE ${APP_DB_USER} CREATEDB;
SQL
