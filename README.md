# <img alt="" width="40" src="public/icons/spliit-192.png" /> Spliit

Spliit is an open-source app for sharing expenses and settling balances. This
fork of [Spliit](https://github.com/spliit-app/spliit) runs on a Node.js server
with PostgreSQL.

[Setup](#run-locally-with-nodejs) · [Self-hosting](#self-host-on-a-nodejs-server) ·
[Configuration](#configuration) · [Receipt scanning](#create-expense-from-receipt)

## Features

- Share groups by link and record expenses, reimbursements and recurring payments.
- Split expenses equally, by shares, by percentage or by amount.
- Filter transactions, review spending reports and export CSV or JSON.
- Import Splitwise CSV exports from the admin dashboard.
- Use invite-only accounts for saved groups, comments and settlement IBANs.
- View recent transactions and capture expenses offline.
- Store receipt photos locally and scan, translate and assign their items with Ollama.

## Run locally with Node.js

Install Node.js 26 LTS (with npm 11 or newer) and start a PostgreSQL service,
or use an existing PostgreSQL server. Create a database for Spliit and a
login role that owns it. For example, on a local PostgreSQL installation, run
`createuser --pwprompt spliit` and `createdb --owner=spliit spliit` as a
PostgreSQL administrator.

Copy `.env.example` to `.env` and set `POSTGRES_PRISMA_URL` and
`POSTGRES_URL_NON_POOLING` to your PostgreSQL connection URL. For a direct
local connection, both can use the same URL
(`postgresql://spliit:<password>@127.0.0.1:5432/spliit`).

```sh
npm ci       # Installs dependencies, applies migrations and generates Prisma Client
npm run dev
```

Open `http://localhost:3000` for development.

## Self-host on a Node.js server

Use the same PostgreSQL and `.env` setup as above. From the repository directory,
run the following as the Spliit service user:

```sh
npm ci
npm run build
HOSTNAME=127.0.0.1 PORT=3000 npm start
```

The build prepares the standalone server and its static assets. Set `BASE_URL`
to the URL users visit. Set `HOSTNAME` to an address reachable by your reverse
proxy if it connects from a different host.

For a service managed by systemd, set its working directory to the repository
and run the standalone server with the service user's environment:

```ini
[Unit]
Description=Spliit
After=network.target

[Service]
User=spliit
WorkingDirectory=/opt/spliit
Environment=HOSTNAME=127.0.0.1
Environment=PORT=3000
ExecStart=/usr/bin/node --env-file=/opt/spliit/.env /opt/spliit/.next/standalone/server.js
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

Adjust the Node.js binary and repository paths to match your installation. On
updates, run `npm ci` and `npm run build` before restarting the service.
If you enable attachments or receipt scanning, set `EXPENSE_DOCUMENTS_DIR`
to an absolute, writable path outside the build directory.

### Upgrade an existing Debian or Ubuntu installation to Node.js 26

Run these commands as root to add the NodeSource APT repository for Node 26
and install its `nodejs` package.

```bash
apt update && apt install -y ca-certificates curl
curl -fsSLo /root/nodesource-setup.sh https://deb.nodesource.com/setup_26.x
bash /root/nodesource-setup.sh && apt install nodejs
/usr/bin/node --version
```

Check that the version starts with `v26.`. Pull and build the release as the
Spliit service user, using the APT-installed runtime.

```bash
runuser -u spliit -- env PATH="/usr/bin:/bin:$PATH" bash -eu <<'SH'
cd /opt/spliit
git pull --ff-only
node --version
npm ci
npm run build
SH
```

For a custom service at `/etc/systemd/system/spliit.service`, update
`ExecStart` to use `/usr/bin/node` and keep any installation-specific
arguments. Check any existing drop-ins for an older binary path.

```ini
ExecStart=/usr/bin/node --env-file=/opt/spliit/.env /opt/spliit/.next/standalone/server.js
```

Restart and check the service. Adjust the readiness URL if your installation
uses a different address or port.

```bash
systemctl daemon-reload
systemctl restart spliit
curl -fsS http://127.0.0.1:3000/api/health/readiness
```

Future Node 26 updates use `apt update && apt install --only-upgrade nodejs`.
Restart Spliit after APT installs a newer Node.js version. Update any local
build script that still points to a Node.js binary under `/opt`.

### Capture expenses offline

Open a group over HTTPS and enable **Offline capture**. The browser
stores the group details and up to 1,000 recent transactions. You can view
that history, record expenses and attach photos while offline. Saved entries
sync when the app is open with a connection.

Use **Update group data** to refresh the snapshot or **Clear saved
transactions** to clear the history while keeping drafts.

## End-to-end tests

Install the native PostgreSQL server tools (`initdb`, `pg_ctl`, and `createdb`).
On Debian or Ubuntu, use the `postgresql` package. Set `POSTGRES_BIN` if the
tools are in a custom directory. Install the Playwright browser once:

```sh
npm ci --ignore-scripts
npx playwright install --with-deps chromium
npm run e2e
```

The launcher creates a per-suite PostgreSQL database and builds a standalone
Node.js server under `.spliit-tests/e2e`. It waits for the readiness endpoint,
runs Playwright, and stops the server and deletes the test database afterwards.
Run it as a regular user because `initdb` requires one. The default loopback
ports are 3000 for the app and 55431 for PostgreSQL. Override them with
`E2E_HOST_PORT` and `E2E_DB_PORT` when needed.

While writing tests, keep the stack up:

```sh
npm run e2e:up
npm run e2e:test -- --ui
npm run e2e:report
npm run e2e:down
```

Run `npm run e2e:logs` to inspect the build, app and database logs. GitHub Actions
runs the same suite on release tags and by manual dispatch.

## Health check

- `GET /api/health/readiness` and `GET /api/health` check database connectivity and readiness.
- `GET /api/health/liveness` checks whether the process is running.

## Configuration

Set the runtime variables below in `.env` or in the Node.js process environment.

### Application URL

Set `BASE_URL` to the public URL your instance is reachable at. It is used for
metadata, the sitemap, `robots.txt`, and to accept server actions sent to that
host.

```.env
BASE_URL=https://spliit.example.com
```

Defaults to `http://localhost:3000`.

### Access to a self-hosted instance

Anyone with a group link can open the group and add or edit payments for any
participant, including one linked to an account. Deleting or restoring a payment
for a linked participant requires signing in with that account. The guest
participant selection is a display preference.
You can add instance-wide authentication at your web application firewall or
reverse proxy without configuring authentication headers in Spliit.

To require WAF authentication for admin pages and routes, protect `/admin`
and `/api/admin`, including their subpaths. Group creation and admin-authorized
group deletion also use the shared `/api/trpc/` endpoint, where Spliit checks the
admin session. Keep `/account/setup` and `/api/account/setup` accessible to invited users.
Set `SPLIIT_ADMIN_CLIENT_IP_HEADER` to a header your WAF overwrites with the client
IP to add a per-client admin sign-in limit.

For HTTPS deployments, set `BASE_URL` to the browser-facing origin. If you use
a proxy or WAF, restrict direct access to the Node port. Keep PostgreSQL and
Ollama on private interfaces, rate-limit public requests, and keep group URLs
out of shared logs.

### Create groups as an admin

New groups are created from `/admin`. The instance has one administrator
configured in `.env`, with the username `admin` by default. Group participants
continue to use shared group links.

Set the admin credentials in the server's `.env`. Use a unique password of at
least 14 characters.

```.env
SPLIIT_ADMIN_USERNAME=admin
SPLIIT_ADMIN_PASSWORD="your-long-unique-password"
```

Restrict `.env` to the service account and keep it outside version control.
Use the browser-facing HTTPS `BASE_URL` when connecting over the network. A
loopback HTTP address is supported for local access. Apply migrations with
`npm ci`, restart the app with its updated environment, then open `/admin` to
sign in. Until a password is configured, group creation is disabled. Changing
the password and restarting invalidates existing admin sessions.

### Optional user accounts

In **Admin → User accounts**, create a username and share the setup link
privately. The link expires after 24 hours and can be used once. Generating a
replacement invalidates the previous link. Use the public `BASE_URL` so invite
links point to your instance.

Search **Accounts** and **Groups** to manage memberships, sign out sessions
or reset passwords. Use **Link account** to connect an existing participant
to an account. If the person already joined with a duplicate entry, use
**Merge participants** and keep their original entry.

Users sign in at `/account` or join from a group link. Saved groups appear on
their home page. Users with an account can comment on transactions and store
an IBAN for settlements. Anyone with the group link can read comments and see
the recipient IBAN when the group has a suggested settlement to that person.

### Default currency

Set `DEFAULT_CURRENCY_CODE` to pre-select a currency on the new-group form.

```.env
DEFAULT_CURRENCY_CODE=EUR
```

Defaults to `USD`.

### Migrating from the `NEXT_PUBLIC_*` variables

Next.js inlines `NEXT_PUBLIC_`-prefixed variables at build time. Use the runtime
variables below to configure the server at startup:

| Old (build-time)                       | New (runtime)              |
| -------------------------------------- | -------------------------- |
| `NEXT_PUBLIC_BASE_URL`                 | `BASE_URL`                 |
| `NEXT_PUBLIC_DEFAULT_CURRENCY_CODE`    | `DEFAULT_CURRENCY_CODE`    |
| `NEXT_PUBLIC_ENABLE_EXPENSE_DOCUMENTS` | `ENABLE_EXPENSE_DOCUMENTS` |
| `NEXT_PUBLIC_ENABLE_RECEIPT_EXTRACT`   | `ENABLE_RECEIPT_EXTRACT`   |
| `NEXT_PUBLIC_ENABLE_CATEGORY_EXTRACT`  | `ENABLE_CATEGORY_EXTRACT`  |

The old variables are still supported. To migrate, use the runtime names in your
`.env` or service environment.

## Opt-in features

### Expense documents

Spliit can attach JPEG and PNG images up to 5 MB to expenses. Enable uploads and
optionally configure the directory:

```.env
ENABLE_EXPENSE_DOCUMENTS=true
EXPENSE_DOCUMENTS_DIR=expense-documents
```

The app writes the files to the server's filesystem. Run it on a host with
persistent, writable storage and back up the directory with the database.
Use an absolute directory outside the web root and give the Spliit service
account access to it. Set a filesystem quota or use a dedicated volume so legacy files
and pending cleanup cannot fill the system disk.

New uploads expire after 24 hours if they have no attachment or scan reference.
Removing the last reference blocks new downloads immediately. The Node process
cleans up the corresponding files in the background. It also accounts for
existing attachments in the storage limits as it reconciles the directory.
The storage limits are 250 MiB per group and 2,000 MiB per instance. Uploads,
scans and exports have hourly limits per group and instance. Group creation
has an hourly instance limit. Exports return HTTP 413
when a group's record count exceeds the supported export size.

New uploads use the local directory. Existing S3 attachments can be opened
explicitly from the attachment dialog while their original URLs remain
accessible. Old objects are managed in the original bucket.

### Group deletion

You can let users delete their groups. Deleting a group only schedules it for
deletion: it can be restored for 30 days. Groups whose grace period has ended
are then permanently deleted, along with their uploaded documents, by
`GET /api/cron/purge-deleted-groups`, which has to be called on a schedule
(daily is enough). Without that scheduled call, nothing is ever deleted, which
is why the feature is disabled by default.

To enable it, set both variables below, then schedule the call:

```.env
ENABLE_GROUP_DELETION=true
CRON_SECRET=a-long-random-string
```

```sh
curl -H "Authorization: Bearer $CRON_SECRET" https://your-instance/api/cron/purge-deleted-groups
```

On Vercel, `vercel.json` already schedules this call daily as a
[cron job](https://vercel.com/docs/cron-jobs), which sends the header
automatically. The response lists the purged groups; it has a 500 status when
some failed, in which case they are retried on the next call.

Once its deletion date has passed, a group can no longer be restored, even if
it has not been purged yet. If you disable the feature later, groups that were
already scheduled can still be restored, and are still purged as long as the
call keeps being made.

### Create expense from receipt

To enable receipt scanning, set the base URL of your Ollama server and the
tags of two installed models. Set `OLLAMA_API_KEY` if your server or reverse
proxy requires bearer authentication.

```.env
ENABLE_RECEIPT_EXTRACT=true
OLLAMA_BASE_URL=https://ollama.example.com
OLLAMA_RECEIPT_OCR_MODEL=glm-ocr
OLLAMA_RECEIPT_MODEL=gemma3:12b
```

Remote Ollama endpoints require HTTPS. HTTP is permitted on loopback. If a
private encrypted tunnel already protects the connection to Ollama, explicitly
set `OLLAMA_ALLOW_INSECURE_TRANSPORT=true` to use HTTP inside it. The bearer
token is checked by your Ollama proxy. Allow only Spliit to reach Ollama and
keep port 11434 off the public Internet.

Spliit stores the receipt locally and sends the image to the OCR model
through `/api/generate`. It sends a copy of the transcript with references next
to the printed amounts to the formatter through `/api/chat`. The formatter
assigns the printed amounts and discounts to items. The review dialog shows the
formatted items and highlights any difference from the printed grand total.
Unclear prices can be filled in manually. Failed scans can also be retried.

Use **Translate items** in the review or on a saved receipt. To translate
during the scan, choose a language at upload. Both use the receipt formatter,
and results are saved by language alongside the original names.

| Optional setting                    | Effect                                                                                                          |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `OLLAMA_RECEIPT_TIMEOUT_SECONDS`    | Sets the scan deadline from 1 to 600 seconds. The default is 120, and OCR can use up to one third.              |
| `OLLAMA_RECEIPT_DISABLE_THINKING`   | Sends `think: false` to the receipt formatter.                                                                  |
| `OLLAMA_RECEIPT_KEEP_MODELS_LOADED` | Keeps both models loaded after use. Set Ollama's `OLLAMA_MAX_LOADED_MODELS` to at least 2 if the host has room. |
| `OLLAMA_RECEIPT_IMAGE_MAX_EDGE`     | Limits the longest edge of the copy sent to Ollama.                                                             |

Crop and upload the receipt, then follow its status under **Receipt scans**.
The background queue survives restarts and allows up to 20 scans per group
and 30 pending or running scans across the instance. The admin dashboard
shows timings and errors for preparation, OCR, formatting and translation.

Review the extracted items, assign participants and confirm who paid. Linked
discounts reduce the item's price. Basket-wide discounts stay separate.
Participants can share the entire receipt or split individual items using
different weights. Saving the expense stores the item amounts and assignments,
which you can change later with **Edit receipt items**. Prices use the group's
currency.

#### Measure receipt accuracy and scan time

The Spliit server log reports OCR time and Ollama request time. When Ollama
supplies detailed timings, the log reports model-load time, input and output
token counts, prompt processing time, and generation time. The `ocrTiming`
field contains those figures for Ollama OCR. Receipts and extracted text are
excluded from these timing logs.

Spliit uses a 2.5-megapixel target for the OCR copy. Automatic resizing keeps
at least 1,000 pixels on the shorter edge whenever the upload provides them.
For fine print, select **Keep more image detail on rescan** in the receipt
review. This bypasses the pixel target. The optional
`OLLAMA_RECEIPT_IMAGE_MAX_EDGE` setting still caps the long edge for every scan.
The stored receipt is available at its upload resolution (up to 2560 px).

To compare formatters using the same OCR model and image resolution, create a local JSON
corpus with image paths relative to the manifest and manually verified prices:

```json
[
  {
    "image": "receipt.jpg",
    "total": 4.25,
    "currency": "EUR",
    "items": [
      { "name": "Sandwich", "amount": 2.75 },
      { "name": "Coffee", "amount": 1.5 }
    ]
  }
]
```

From the repository, with Spliit's usual `.env` and PostgreSQL running:

```sh
npm exec -- tsx --env-file=.env scripts/benchmark-receipts.ts corpus.json spliit-gemma3 qwen3-vl:8b-instruct
```

Use the model tags from your Ollama server. The benchmark reports exact matches
and median successful scan time per formatter. Product names must match after
normalizing case and whitespace. It checks each name and price, preserving
duplicates, so swapped prices count as errors even if the total agrees. The
benchmark reads categories from PostgreSQL and sends the supplied images to
the configured Ollama server. It writes no expenses or attachments.

### Category suggestions

Enable category suggestions from expense titles with an OpenAI API key.

```.env
ENABLE_CATEGORY_EXTRACT=true
OPENAI_API_KEY=XXXXXXXXXXXXXXXXXXXXXXXXXXXX
```

The model defaults to `gpt-5-nano` and can be changed with the optional `OPENAI_MODEL_CATEGORY_EXTRACT` variable.

Set `OPENAI_BASE_URL` to use another OpenAI-compatible endpoint.

```.env
OPENAI_BASE_URL=http://localhost:11434/v1
OPENAI_MODEL_CATEGORY_EXTRACT=name-of-a-text-model
```

The provider needs to support the `json_schema` response format for category extraction.

## Contributing

Open an issue or pull request in this repository. Translations are in
[`messages/`](./messages), and the underlying project is
[upstream Spliit](https://github.com/spliit-app/spliit).

## License

MIT, see [LICENSE](./LICENSE).
