# test

Integration tests that run against the local Postgres from `docker-compose.yml` (start it with `docker compose up -d test-db` from the repo root). They read `TEST_DATABASE_URL`, default to the local test database, and refuse any non-local host. Unit tests sit next to their source as `*.test.ts`.
