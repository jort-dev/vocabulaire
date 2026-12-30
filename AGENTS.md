# Vocabulaire

A word list for language learners: words with a translation, example sentences, a picture (uploaded or made by Gemini) and speech. Every user has a public page (`/?user=name`, `/` is the primary user). Changing something needs that user's password or the admin's (`/admin`). Update this file when something here changes.

- Live: https://vocabulaire.jort.dev. Node + Express (`server/`), React + Vite (`src/`), PostgreSQL. All TypeScript, no Firebase
- Preview: `createdb vocabulaire_dev` once, `echo 'a password' | npx tsx server/admin-password.ts`, then `npm run dev`. Pictures by Gemini need `GEMINI_API_KEY`
- Go live after every change: `publish vocabulaire "commit message"`. It tests, builds, commits, backs up, restarts, goes back to the old version if the new one fails, and pushes
- `npm test` runs the real server on the database `vocabulaire_test`, which it empties first
- This repo is public: never commit passwords, keys or people's words
- `README.md` stays this short

## Server (`server/`)
- `index.ts`: all addresses of the API. `words.ts`: words and lists. `backup.ts`: backup and restore. `images.ts`, `google.ts` (Gemini and speech), `auth.ts`, `schema.ts` (runs at every start, so it has to be repeatable)
- Every change returns all data of the user, and raises their `version`. Open pages check that every 5 seconds
- `onlyOwner` guards everything that changes something, for the user in `?user=`. Queries always also check `user_id`
- Pictures are in the database, so a database backup has everything. Unused ones are removed after a day, because of undo
- Pictures from other websites are downloaded by the server. `images.ts` refuses this computer and the home network: keep it that way
- The order of the words is their `created_at`. Sorting swaps those times

## Client (`src/`)
- `App.tsx`: the page. `dialogs.tsx`: the windows. `WordForm.tsx`: the fields of a word, for adding and editing. `Admin.tsx`. `ui.tsx`: shared parts
- `style.css`: the look of the jort.dev home page: white, green `#388e3c`, Merriweather, the banner. No external fonts or scripts
- Holding the title for a second opens `/admin`

## On the server
- `ops/install`: Linux user, database, folders and services. nginx and `publish` are in `~/projects/jortdev/ops`
- Service `vocabulaire` on 127.0.0.1:5081, releases in `/srv/vocabulaire`. Logs: `journalctl -u vocabulaire`
- The Gemini key is in `/etc/vocabulaire/env` (root only)
- Backups: every night in `/var/lib/vocabulaire/backups`, kept for 30 days. Restore: `sudo -u vocabulaire pg_restore --clean --if-exists -d vocabulaire <file>`
- Forgot the admin password: `echo 'new one' | sudo -u vocabulaire env DATABASE=vocabulaire node /srv/vocabulaire/current/build/server/admin-password.js`
