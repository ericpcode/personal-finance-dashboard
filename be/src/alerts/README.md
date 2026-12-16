# alerts

Discord webhook alerts. Alerts never contain financial data.

`discord.ts` posts one plain-text message to `DISCORD_WEBHOOK_URL` with a 5-second timeout and mentions disabled. It never throws: a failed send returns `false`. `sync:all` uses it to send one generic, counts-only message when a run doesn't fully succeed. Never put institution or account names, amounts, ids, tokens, or error text in a message, and never log the webhook URL (it holds a secret token).
