# alerts

Discord alerts with severity levels. Alerts never contain financial data. The catalog, settings, and what to do for each alert are in `docs/ALERTS.md`.

- `catalog.ts`: the closed list of alerts (id, severity P1 to P4, fixed title, fixed hint, and the few counts each may show). All alert text lives here.
- `format.ts`: builds the Discord embed and the console line from the catalog. Only checked whole numbers and one closed word get in. Only P1 can mention a user.
- `config.ts`: reads and validates the settings (`DISCORD_WEBHOOK_URL`, `DISCORD_WEBHOOK_URL_P1`, `DISCORD_P1_MENTION`, `ALERT_SEND_SUMMARY`). An invalid value is ignored and only its name is printed.
- `alerter.ts`: raises alerts, each id at most once per run; P4 only when summaries are on; a clean no-op with no webhook. It never throws.
- `discord.ts`: validates webhook URLs (https, discord.com or discordapp.com) and posts with a 5-second timeout. It never throws: a failed send returns `false`.
- `stale.ts`, `checkStale.ts`, `staleDb.ts`: the staleness check behind `npm run alerts:check-stale`. Pure threshold rules (backup age from file-name timestamps, sync age, limits, Mondays), an orchestrator with everything injected, and three small database reads.
- `testCommand.ts`: the logic behind `npm run alerts:test`, which sends nothing unless given `--send`.

Never put institution or account names, amounts, ids, tokens, URLs, or error text in an alert, and never log the webhook URL (it holds a secret token).
