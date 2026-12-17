# Offsite backups

`npm run backup:offsite` copies the encrypted backup files to storage outside your computer, with [rclone](https://rclone.org). Google Drive is the first setup, but nothing in the code is specific to it: the provider lives entirely in rclone's config, so an S3-compatible bucket (Cloudflare R2, Backblaze B2) works the same way. Setup checklists for both are below.

Nobody but you runs this: the setup steps, the first upload, and every command on this page are yours to run. Never paste the rclone config file, a token, a client secret, or an access key anywhere (chat, a ticket, a commit, a log).

## What it does

- **Uploads only what is not there yet.** For each kind of backup it compares the local files with the remote folder by name and size (and checksum, when the provider reports one) and uploads the missing ones, newest first. Run it twice and the second run uploads nothing.
- **Never deletes and never overwrites.** The program can only list files and copy one file to a new remote name. It has no way to run a delete, move, or sync command, and a same-name file that differs is reported as a failure and left alone. How long copies are kept offsite is therefore your decision (see [Retention](#retention-and-pruning-by-hand)).
- **Checks what it uploaded.** After uploading it lists the remote again and confirms each new file's size (and MD5, if the provider gives one) before counting it.
- **Remembers the newest confirmed copy** (a timestamp, nothing else) in the database, so the `offsite_copy_too_old` check never needs the network.
- **Copies ciphertext only.** The files are already encrypted (AES-256-GCM, `BACKUP_ENCRYPTION_KEY`). The remote sees only file names that are timestamps.
- **Layout:** `<OFFSITE_PATH>/db/db-<UTC timestamp>.dump.enc` and `<OFFSITE_PATH>/tokens/tokens-<UTC timestamp>.tokens.enc`.
- **Which kinds:** the same ones `BACKUP_KINDS_EXPECTED` names (default `db,tokens`; the jobs container uses `db`).
- **Where it runs:** on the PC now, as a daily Windows task (it only uploads what is new, so a missed day is retried). Later also in the jobs container. It is not behind the active-runner guard: it only copies files that already exist, so running it in both places is safe.
- **Output** is timestamped, with counts and fixed text only. rclone's own output is never printed, because it can name remotes or carry parts of the login.

## Settings

| Variable                | Meaning                                                                                                                                                                                 |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `OFFSITE_REMOTE`        | The remote's name in the rclone config (letters, digits, `_`, `-`). **Also switches on the `offsite_copy_too_old` alert.** Set it last (see [Order](#order-of-setup)).                  |
| `OFFSITE_RCLONE_CONFIG` | Absolute path of the rclone config file. It holds the login token, so it must be outside the repository (the code refuses a path inside it).                                            |
| `OFFSITE_PATH`          | Folder under the remote's root. Default `pfd-backups`. For an S3-compatible remote the first part is the **bucket**, for example `my-bucket/pfd-backups`.                               |
| `OFFSITE_RCLONE_BIN`    | The rclone program, if it is not on `PATH`. Default `rclone`. On Windows with winget, set the full path to the real `rclone.exe` in `be/.env` (see the Google Drive checklist, step 1). |

## Order of setup

1. Do one of the provider checklists below. You end with an rclone config file outside the repository.
2. Put `OFFSITE_RCLONE_CONFIG` and `OFFSITE_PATH` in `be/.env`. **Leave `OFFSITE_REMOTE` out of `be/.env` for now.**
3. Do the first upload by hand, naming the remote only for that command (PowerShell):

   ```powershell
   $env:OFFSITE_REMOTE = '<your remote name>'
   npm --prefix be run backup:offsite
   npm --prefix be run restore:check -- --offsite
   Remove-Item Env:OFFSITE_REMOTE
   ```

   The upload should end with `Offsite copy complete`. The restore check downloads the newest copy, verifies it, decrypts it, restores it into the local test database, and deletes the download.

4. **Only after that succeeds, add `OFFSITE_REMOTE=<your remote name>` to `be/.env`.** Setting it turns on the `offsite_copy_too_old` check (P1). That check treats "nothing recorded" as too old, so if you set it before the first successful upload, the P1 alert fires at once. A successful upload with `DATABASE_URL` set is what records the first copy.
5. Register the scheduled task (it is also safe to do this earlier, but until step 4 it exits with code 2 and "not set up"):

   ```powershell
   powershell -NoProfile -File deploy\windows\register-tasks.ps1          # preview
   powershell -NoProfile -File deploy\windows\register-tasks.ps1 -Apply
   ```

   The task is `finance-backup-offsite`, daily at 04:00 (Eastern, see `docs/DEPLOYMENT.md`).

## Checklist: Google Drive

Everything here is done by you, in your browser and a terminal. The Google Cloud Console's menus change from time to time and these steps come from rclone's documentation and general knowledge of Google's console, not from running them: if a name differs, look for the same setting.

**Why your own client ID:** rclone's built-in Google client ID is being retired during 2026, and its documentation says creating your own is now required. With the `drive.file` scope, rclone can see only files its own client ID created, so the client ID is part of how you find your backups later. **Write the client ID and client secret in your password manager now.**

1. **Install rclone** on the PC, at the version in `be/Dockerfile` (`RCLONE_VERSION`, currently 1.76.1) so the PC and the container behave the same. For example `winget install Rclone.Rclone` (check the version it installs), or download the zip from `downloads.rclone.org` and check it against that release's `SHA256SUMS`.

   **On Windows, tell the job where rclone really is.** `winget` installs rclone as a shortcut (an alias) that a program with a minimal environment, such as the scheduled job, cannot find. Find the real program:

   ```powershell
   Get-ChildItem "$env:LOCALAPPDATA\Microsoft\WinGet\Packages" -Recurse -Filter rclone.exe | Select-Object -ExpandProperty FullName
   ```

   Then set `OFFSITE_RCLONE_BIN` to that full path in **`be/.env`** (not only in your own shell, which the scheduled task does not share), for example `OFFSITE_RCLONE_BIN=C:\Users\<you>\AppData\Local\Microsoft\WinGet\Packages\<package folder>\rclone.exe`. The path is used as is, so it may contain spaces but no quotes. A winget upgrade changes the folder name: if the job starts failing with "rclone was not found" after an upgrade, look the path up again.

2. **Create a Google Cloud project** (console.cloud.google.com), for example "pfd-backups". Use your own Google account.
3. **Enable the Google Drive API** for that project.
4. **Configure the consent screen** (called "OAuth consent screen" or "Google Auth Platform" depending on the console version):
   - User type **External** (a personal Google account has no other choice).
   - Fill in the app name, your support email, and your developer contact email. These are required before you can publish.
   - Add the scope `https://www.googleapis.com/auth/drive.file` (shown as "See, edit, create, and delete only the specific Google Drive files you use with this app").
   - While the app is in **Testing**, add your own Google account as a test user.
5. **Publish the app to production** ("Publish app" on the consent screen or Audience page, then confirm). **This matters:** in Testing mode Google expires the login after about a week (rclone's documentation says so), and every backup after that would fail until you signed in again. `drive.file` is, as far as I know, a non-sensitive scope, so publishing should not require Google's verification review (rclone's documentation says verification is "in most cases" not required). Treat that as something to confirm on screen.
6. **Create the OAuth client:** Credentials, Create credentials, OAuth client ID, application type **Desktop app**. Copy the client ID and client secret straight into your password manager.
7. **Create the rclone remote**, writing the config to the path you chose, outside the repository (for example `%LOCALAPPDATA%\pfd-rclone\rclone.conf`):

   ```powershell
   New-Item -ItemType Directory -Force "$env:LOCALAPPDATA\pfd-rclone" | Out-Null
   rclone config --config "$env:LOCALAPPDATA\pfd-rclone\rclone.conf"
   ```

   Answer: `n` (new remote), a name (this becomes `OFFSITE_REMOTE`), storage type `drive`, your client ID, your client secret, scope **`drive.file`**, leave the rest blank/default, and answer `y` to "Use web browser to automatically authenticate". rclone opens your browser and listens on `http://127.0.0.1:53682/` only during sign-in (Windows may ask to allow it through the firewall; allow it for private networks).

8. **The unverified-app warning.** Because the app is yours and not reviewed by Google, the sign-in page may say "Google hasn't verified this app". That is expected for your own client. Check that the app name is the one you created, choose Advanced, then "Go to <app name> (unsafe)", and allow access. If the page asks for anything beyond "only the specific files you use with this app", stop and cancel: the scope is wrong.
9. **Lock the file down:** `icacls "$env:LOCALAPPDATA\pfd-rclone\rclone.conf" /inheritance:r /grant:r "$env:USERNAME:F"`.
10. Continue with [Order of setup](#order-of-setup) step 2.

**If "Publish app" is disabled or missing:**

- The consent screen is probably incomplete. Fill in the app name, support email, developer contact email, and the scope, save, and look again.
- On the newer console it is on the **Audience** page ("Publishing status", then Publish app).
- If the project belongs to a Google Workspace organization, an administrator may restrict it. Create the project under a personal Google account instead.
- A project whose user type is **Internal** (Workspace only) has no Testing period and its logins do not expire after a week, which is also fine if every user is in that organization.
- If you cannot publish at all, you can stay in Testing, but the login then expires about weekly. rclone reports that as an expired login, `backup:offsite` raises `offsite_upload_failed` with a fixed hint, and you must run `rclone config reconnect <remote>: --config "<path>"` each time. This is a poor way to run backups: prefer publishing, or use the S3-compatible checklist.

**What `drive.file` means in practice:**

- The folder `pfd-backups` (or your `OFFSITE_PATH`) is created by rclone in My Drive. You can see it and its files in the Drive web page. You cannot point it at a folder you created yourself in the web page, because rclone cannot see that.
- If you ever create a new client ID, rclone no longer sees the old files and would upload everything again into a new folder tree. Keep the same client ID.
- A stolen token can delete the files it created. This program never deletes, but anyone holding the config file could. Guard the file like a password, and prefer a storage key without delete rights if your provider offers one (below).

## Checklist: S3-compatible storage (Cloudflare R2 or Backblaze B2)

This is the safer choice if you want a key that cannot delete. Again, rclone's documentation for these providers is the reference; the steps below are the shape of it.

**Cloudflare R2**

1. Create an R2 bucket (private, the default).
2. Create an API token with **Object Read & Write**, limited to that one bucket. Note the **account ID**, the **access key ID**, and the **secret access key** (shown once). Put them in your password manager.
3. `rclone config --config "<path outside the repo>"`: `n`, a name, storage `s3`, provider `Cloudflare`, then the access key ID and secret, region `auto`, and the endpoint `https://<account ID>.r2.cloudflarestorage.com`. If the token cannot create buckets, set `no_check_bucket = true` in the remote's section of the config file by editing it in a text editor on your own.
4. `OFFSITE_PATH=<bucket name>/pfd-backups` (the bucket is the first part).
5. R2 object read and write permission includes delete, so the "never deletes" guarantee here rests on this program. A lifecycle or retention rule on the bucket (your own choice) can add protection.

**Backblaze B2**

1. Create a private bucket.
2. Create an **application key restricted to that bucket**, with list, read, and write capabilities, and **without delete capability**. Note the key ID and the application key (shown once).
3. Either use rclone's native `b2` storage type (account = key ID, key = application key) or B2's S3-compatible endpoint with type `s3`. The program does not care which.
4. `OFFSITE_PATH=<bucket name>/pfd-backups` for the S3 type; for the native `b2` type the bucket is also the first part.
5. With no delete capability, a stolen key can add files but cannot remove your backups.

Then continue with [Order of setup](#order-of-setup) step 2. Nothing in `be/` changes between providers: only the config file, `OFFSITE_REMOTE`, and `OFFSITE_PATH`.

## Retention and pruning by hand

- **Locally**, `backup:db` keeps the newest 14 database backups (`--keep`). `backup:tokens` does not delete anything today, so token backups accumulate (one small file per run) until you remove them.
- **Offsite**, nothing is ever deleted by the program, so copies pile up. That is deliberate: a script that can delete remote backups is a script that can destroy them.
- **When you prune the remote by hand, only delete files that are older than your local retention window, that is, files that no longer exist in your local backup folder.** A file that is still present locally but missing remotely is uploaded again on the next run. So deleting a recent remote copy does not free anything: it comes back, and for that run you have no offsite copy of it. A safe rule: find the oldest file still in your local backup folder, and delete from the remote only files older than that one. For token backups, which are never pruned locally, delete the local files you no longer need first, and only then the remote copies.
- **Always keep the newest few remote copies**, even if the local folder has pruned them for some reason.
- **Google Drive's trash:** a file deleted in the Drive web page goes to the trash first. Trashed files still count toward your storage until the trash is emptied (rclone's documentation implies this: its `cleanup` command is what empties it, and it says Drive takes time to do so). Empty the trash in the web page if you need the space back. Do not use rclone's delete commands for this: the safest pruning is in the web page, by hand.
- **S3-compatible:** delete old objects in the provider's console (or let a lifecycle rule you chose do it).

## Alerts

| Alert                   | Severity | When                                                                                                                                                                                             |
| ----------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `offsite_upload_failed` | P2       | `backup:offsite` failed for any reason (including an expired login, a missing rclone, or a file that differs from its remote copy). Run it by hand to see the fixed message.                     |
| `offsite_copy_too_old`  | P1       | `alerts:check-stale`: the newest offsite copy of an expected kind is **more than 14 days** old, or none is recorded. Only checked when `OFFSITE_REMOTE` is set. Follows `BACKUP_KINDS_EXPECTED`. |

Details and wording are in `docs/ALERTS.md`.

- If a kind's local backup is itself stale, only `backup_stale` is raised for it, not both.
- The check reads the database, not the remote. If you change remotes or wipe the remote by hand, the next `backup:offsite` re-uploads what is missing and records the new newest copy.
- **Gap:** after the jobs cutover, the container's check expects `db` only, so nothing alerts if the PC's token offsite uploads stop (a failed upload still alerts). This is the same gap as for `backup:tokens`, listed in `docs/ROADMAP.md`.

## When the login expires or is revoked

`backup:offsite` fails with "the login has expired or was revoked" and raises `offsite_upload_failed`. Sign in again:

```powershell
rclone config reconnect <your remote name>: --config "$env:LOCALAPPDATA\pfd-rclone\rclone.conf"
```

Then run `npm --prefix be run backup:offsite` by hand once.

## In the jobs container (Stage 2)

- The image has a pinned rclone (`be/Dockerfile`: the official release, checked against a pinned SHA256). The job is `docker compose --profile jobs run --rm jobs backup-offsite`.
- The config lives in the named volume `rclone_config`, mounted at `/rclone`. It must be writable because rclone rewrites its token there. You put the config in the volume once, by hand, from a folder that holds your config file (use `MSYS_NO_PATHCONV=1` in Git Bash):

  ```powershell
  docker run --rm -v pfd_rclone_config:/rclone -v "<folder holding rclone.conf>:/seed:ro" --entrypoint sh pfd-jobs:local -c "cp /seed/rclone.conf /rclone/rclone.conf && chmod 600 /rclone/rclone.conf"
  ```

  The volume name starts with `pfd_` because the compose project is named `pfd`. The same config in two places works as long as the login stays valid; if you prefer, sign in again for the container with a second remote.

- Set `OFFSITE_REMOTE` and `OFFSITE_PATH` in `deploy/.env` only after the PC's first upload succeeded, for the same reason as above.
- Register the container's task with `register-tasks.ps1 -Mode container` (it adds `finance-backup-offsite-container`; the PC's own task stays, because it copies the token backups).

## Restoring from offsite

- **Check that it works:** `npm --prefix be run restore:check -- --offsite` (database) or `-- --offsite tokens`. It downloads the newest copy into a new temporary folder outside the repository, verifies size and checksum against the remote listing, runs the normal restore check, and removes the download, even on failure.
- **To really restore** on a new machine you need: rclone, the config file (or sign in again with the **same client ID and secret**, which is why they are in your password manager), and `BACKUP_ENCRYPTION_KEY`. Download the file you want with `rclone copyto` by hand, then use the normal `restore:check` / `restore:tokens` steps in `docs/DATABASE.md`. Without `BACKUP_ENCRYPTION_KEY` the copies cannot be opened by anyone, you included.

## What I could not test

Written without access to your Google account or storage, so these are untested and you should treat the first run as the test:

- The Google Cloud console steps, the consent screen and publishing, the unverified-app screen, and whether publishing needs verification for `drive.file`.
- `drive.file` with your own client ID against real Drive, and Drive's trash and quota behaviour.
- `rclone config`, the browser sign-in on Windows, `rclone config reconnect`, and writing the config from a container.
- The R2 and B2 settings above against real buckets.
- The `winget` package id, and where it puts `rclone.exe` on your PC (the path lookup above is the way to find out).
- Everything that talks to a real remote. The code's tests use a fake rclone over a temporary folder.
