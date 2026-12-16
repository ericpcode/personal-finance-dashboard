# security

Encryption for stored secrets. `tokenCrypto.ts` encrypts Plaid access tokens with AES-256-GCM using the key in `TOKEN_ENCRYPTION_KEY`. See "Token encryption" in `docs/ARCHITECTURE.md`.

`fileCrypto.ts` encrypts backup files (streaming AES-256-GCM, key `BACKUP_ENCRYPTION_KEY`). See "Backups" in `docs/ARCHITECTURE.md`.
