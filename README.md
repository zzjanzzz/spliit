[<img alt="Spliit" height="60" src="https://github.com/spliit-app/spliit/blob/main/public/logo-with-text.png?raw=true" />](https://spliit.app)

Spliit is a free and open source alternative to Splitwise. You can either use the official instance at [Spliit.app](https://spliit.app), or deploy your own instance:

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fspliit-app%2Fspliit&project-name=my-spliit-instance&repository-name=my-spliit-instance&stores=%5B%7B%22type%22%3A%22postgres%22%7D%5D&)

## Features

- [x] Create a group and share it with friends
- [x] Create expenses with description
- [x] Display group balances
- [x] Create reimbursement expenses
- [x] Progressive Web App
- [x] Select all/no participant for expenses
- [x] Split expenses unevenly [(#6)](https://github.com/spliit-app/spliit/issues/6)
- [x] Mark a group as favorite [(#29)](https://github.com/spliit-app/spliit/issues/29)
- [x] Tell the application who you are when opening a group [(#7)](https://github.com/spliit-app/spliit/issues/7)
- [x] Assign a category to expenses [(#35)](https://github.com/spliit-app/spliit/issues/35)
- [x] Search for expenses in a group [(#51)](https://github.com/spliit-app/spliit/issues/51)
- [x] Upload and attach images to expenses [(#63)](https://github.com/spliit-app/spliit/issues/63)
- [x] Create expense by scanning a receipt [(#23)](https://github.com/spliit-app/spliit/issues/23)

### Possible incoming features

- [ ] Ability to create recurring expenses [(#5)](https://github.com/spliit-app/spliit/issues/5)
- [ ] Import expenses from Splitwise [(#22)](https://github.com/spliit-app/spliit/issues/22)

## Stack

- [Next.js](https://nextjs.org/) for the web application
- [TailwindCSS](https://tailwindcss.com/) for the styling
- [shadcn/UI](https://ui.shadcn.com/) for the UI components
- [Prisma](https://prisma.io) to access the database
- [Vercel](https://vercel.com/) for hosting (application and database)

## Contribute

The project is open to contributions. Feel free to open an issue or even a pull-request!
Join the discussion in [the Spliit Discord server](https://discord.gg/YSyVXbwvSY).

### Contribute financially

Spliit is free, open source, and has no ads. Hosting, database and API costs are
paid for by donations. If you want to help keep it that way, you can:

- 🧡 [Support us on Open Collective](https://opencollective.com/spliit) — recurring or one-time,
  with a public and transparent ledger of what comes in and what it is spent on, or
- 💜 [Sponsor me (Sebastien)](https://github.com/sponsors/scastiel).

Contributions of any size are appreciated, and so is simply telling people about
the project.

### Translation

The project's translations are managed using [our Weblate project](https://hosted.weblate.org/projects/spliit/spliit/).
You can easily add missing translations to the project or even add a new language!
Here is the current state of translation:

<a href="https://hosted.weblate.org/engage/spliit/">
<img src="https://hosted.weblate.org/widget/spliit/spliit/multi-auto.svg" alt="Translation status" />
</a>

## Run locally with Node.js

Install Node.js 24 (with npm 11) and start a PostgreSQL service, or use an
existing PostgreSQL server. Create a database for Spliit and a login role
that owns it. For example, on a local PostgreSQL installation, run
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

Open `http://localhost:3000`. For a production build on the same host, use
`npm run build` and start the generated Node.js server from the repository root:

```sh
cp -R public .next/standalone/
cp -R .next/static .next/standalone/.next/
rm -f .next/standalone/.env
HOSTNAME=127.0.0.1 PORT=3000 node --env-file=.env .next/standalone/server.js
```

If you enable attachments or receipt scanning with a standalone build, set
`EXPENSE_DOCUMENTS_DIR` to an absolute, writable path outside `.next` so
receipt files survive rebuilds.

## End-to-end tests

The Playwright suite in `e2e/` drives a real browser against the app running in
Docker, so it exercises the same image users deploy. It needs Docker and a free
port 3000, and nothing else — the stack builds itself from your checkout and
throws its database away afterwards.

```sh
npm run e2e
```

That builds the image, starts app + PostgreSQL from `compose.e2e.yaml`, waits
for `/api/health/readiness`, runs the suite and tears everything down. It never
touches your development stack or `./postgres-data`.

While writing tests it is quicker to keep the stack up:

```sh
npm run e2e:up                  # build and start, then leave it running
npm run e2e:test -- --ui        # iterate (also --headed, --grep, --debug)
npm run e2e:report              # open the HTML report of the last run
npm run e2e:down                # stop and delete the test database
```

`--ui` opens Playwright's UI mode, where you can pick tests, watch them run and
step through a trace. It does not start the stack itself, so run `npm run e2e:up`
first.

If port 3000 is already taken — by `npm run dev`, for instance — set
`E2E_HOST_PORT` on every command of the session, including the test run:

```sh
E2E_HOST_PORT=3100 npm run e2e             # one-shot
E2E_HOST_PORT=3100 npm run e2e:up          # or, for the iteration loop
E2E_HOST_PORT=3100 npm run e2e:test -- --ui
E2E_HOST_PORT=3100 npm run e2e:down
```

The same suite runs in GitHub Actions from the **E2E** workflow, which can be
triggered manually and runs automatically on release tags.

## Run in a container

1. Run `npm run build-image` to build the docker image from the Dockerfile
2. Copy the file `container.env.example` as `container.env`
3. Run `npm run start-container` to start the postgres and the spliit2 containers
4. You can access the app by browsing to http://localhost:3000

## Run with Docker compose

This is a sample `docker-compose.yml` file that you can use to deploy this web app.

```yaml
name: spliit

services:
  app:
    image: ghcr.io/spliit-app/spliit:latest
    user: '1000:1000' # change to your user id or remove if you want root
    ports:
      - '8080:3000/tcp'
    environment:
      POSTGRES_PRISMA_URL: postgresql://spliit:spliit@database:5432/spliit
      POSTGRES_URL_NON_POOLING: postgresql://spliit:spliit@database:5432/spliit
    volumes:
      - ./app/cache:/usr/app/.next/cache
    depends_on:
      - database
    networks:
      - spliit

  database:
    image: postgres:17.3
    user: '1000:1000' # same as above
    environment:
      POSTGRES_USER: spliit
      POSTGRES_PASSWORD: spliit
      POSTGRES_DB: spliit
    volumes:
      - ./database/data:/var/lib/postgresql/data
    networks:
      - spliit

networks:
  spliit:
```

The web app will then be available on your host at http://localhost:8080/.

You can use named volumes in place of bind mounts if you prefer not having
data stored inside local directories.

## Health check

The application has a health check endpoint that can be used to check if the application is running and if the database is accessible.

- `GET /api/health/readiness` or `GET /api/health` - Check if the application is ready to serve requests, including database connectivity.
- `GET /api/health/liveness` - Check if the application is running, but not necessarily ready to serve requests.

## Configuration

Every variable below is read at runtime. For a container deployment, set them in
`container.env` or pass them with `docker run -e`; no rebuild is required, which
means the published image can be configured by whoever runs it.

### Application URL

Set `BASE_URL` to the public URL your instance is reachable at. It is used for
metadata, the sitemap, `robots.txt`, and to accept server actions sent to that
host.

```.env
BASE_URL=https://spliit.example.com
```

Defaults to `http://localhost:3000`.

### Access to a self-hosted instance

Spliit is accessible without a login. Anyone with a group link can read and
edit that group. The active participant selection is a display preference.
You can add instance-wide authentication at your web application firewall or
reverse proxy without configuring authentication headers in Spliit.

For HTTPS deployments, set `BASE_URL` to the browser-facing origin. If you use
a proxy or WAF, restrict direct access to the Node port. Keep PostgreSQL and
Ollama on private interfaces, rate-limit public requests, and keep group URLs
out of shared logs.

### Create groups as an admin

New groups are created from `/admin`. The instance has one administrator
configured in `.env`, with the username `admin` by default. Group participants
continue to use shared group links and can edit expenses without signing in.
The participant selector inside a group controls the displayed identity.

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

### Default currency

Set `DEFAULT_CURRENCY_CODE` to pre-select a currency on the new-group form.

```.env
DEFAULT_CURRENCY_CODE=EUR
```

Defaults to `USD`.

### Migrating from the `NEXT_PUBLIC_*` variables

Earlier versions used `NEXT_PUBLIC_`-prefixed variables for the settings above
and for the opt-in feature flags below. Next.js **inlines those into the app at
build time**, so in a prebuilt image — like the published one — they are frozen
at whatever the release build used and setting them at runtime does nothing. The
runtime variables replace them:

| Old (build-time)                       | New (runtime)              |
| -------------------------------------- | -------------------------- |
| `NEXT_PUBLIC_BASE_URL`                 | `BASE_URL`                 |
| `NEXT_PUBLIC_DEFAULT_CURRENCY_CODE`    | `DEFAULT_CURRENCY_CODE`    |
| `NEXT_PUBLIC_ENABLE_EXPENSE_DOCUMENTS` | `ENABLE_EXPENSE_DOCUMENTS` |
| `NEXT_PUBLIC_ENABLE_RECEIPT_EXTRACT`   | `ENABLE_RECEIPT_EXTRACT`   |
| `NEXT_PUBLIC_ENABLE_CATEGORY_EXTRACT`  | `ENABLE_CATEGORY_EXTRACT`  |

**The old variables still work** — the runtime variant simply takes precedence
when both are set, so there is nothing you have to change immediately. They
remain the right choice if you build your own image and want a setting baked in.
To migrate, drop the `NEXT_PUBLIC_` prefix and set the variable wherever your
container gets its environment.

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
The repository's Docker Compose configuration mounts the default directory at
`/usr/app/expense-documents`. If you change the directory in a container, mount
your persistent storage at the matching path. Keep the directory outside all
web roots, use a dedicated service account and make the directory private to
that account. Set a filesystem quota or use a dedicated volume so legacy files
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

Use **Translate items** and choose a target language in the receipt review or
on a saved expense with receipt items. The translation runs in the background
and its status is available when you reopen the receipt. Spliit stores results
by language and shows them alongside the original names. Both automatic and
on-demand translations use `OLLAMA_RECEIPT_MODEL` and its thinking setting.
When uploading a receipt, select **Automatically translate items after scanning**
and choose a target language. The scan worker uses `OLLAMA_RECEIPT_MODEL` for
this translation and shows it when you review the receipt.

Both calls share the receipt timeout, which defaults to 120 seconds. OCR uses up to one third
of that time. For a slower server, set `OLLAMA_RECEIPT_TIMEOUT_SECONDS` to a
higher value up to 600.

For a thinking-capable formatter, set `OLLAMA_RECEIPT_DISABLE_THINKING=true`
to reserve more of the context window for the receipt output. The scan log
reports `doneReason: 'length'` when Ollama stops at a token limit.

If the Ollama host has room for both models, set
`OLLAMA_RECEIPT_KEEP_MODELS_LOADED=true` in Spliit's `.env` to keep the OCR and
receipt models loaded after their first request. Set Ollama's
`OLLAMA_MAX_LOADED_MODELS` to at least `2` to allow both to stay loaded.
Other models use Ollama's normal keep-alive duration.

Receipt photos and OCR text are untrusted model input. The scanner can return a
bounded set of suggested expense fields. Spliit validates these fields and
requires saving the expense separately. Set `OLLAMA_BASE_URL` to a trusted server
because that server receives the receipt photo and any OCR text.

Review the extracted products and prices, correct the lines or add missing
charges, then select who should cover each line. Discounts Ollama links to a
product reduce its price. Basket-wide and unassigned discounts stay as
separate lines. If you select more than one participant on a line, its cost is
split evenly between them. The resulting
amounts prefill the expense's **By amount** split. Choose who actually paid the
receipt on the expense form. Prices are interpreted in the group's currency.

After cropping and uploading, the receipt appears under **Receipt scans** on
the group's expenses page. The Node server processes one receipt at a time
even if you leave the page. Pending scans and finished results stay in
PostgreSQL across restarts. A scan interrupted by a restart becomes eligible
again after its lease expires, up to the configured Ollama timeout plus one
minute. Up to 20 scans per group and 30 pending or running scans across the
instance can be queued. A failed scan can be retried or entered manually.

Saving the expense removes its entry from the queue and saves the item names,
amounts and participant assignments with the expense. Open the expense and
choose **Edit receipt items** to change the split. Detached photos follow the
same local storage and group cleanup rules as other attachments.

Apply the Prisma migrations when upgrading an existing deployment. The queue
runs inside the long-lived Spliit Node process alongside PostgreSQL.
The admin dashboard shows the latest scan jobs with timings and errors for
preparation, OCR, receipt formatting, and translation.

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

### Deduce category from title

You can offer users to automatically deduce the expense category from the title. Provide an OpenAI API key and configure the following environment variables:

```.env
ENABLE_CATEGORY_EXTRACT=true
OPENAI_API_KEY=XXXXXXXXXXXXXXXXXXXXXXXXXXXX
```

The model defaults to `gpt-5-nano` and can be changed with the optional `OPENAI_MODEL_CATEGORY_EXTRACT` variable.

### Using another OpenAI-compatible provider

Category extraction uses the official OpenAI API by default. Set `OPENAI_BASE_URL` to use a self-hosted or alternative provider:

```.env
OPENAI_BASE_URL=http://localhost:11434/v1
OPENAI_MODEL_CATEGORY_EXTRACT=name-of-a-text-model
```

The provider needs to support the `json_schema` response format for category extraction.

### Analytics

Spliit can report anonymous usage events to an analytics service. **It is disabled by default**: nothing is loaded and nothing is sent unless you select a provider.

Select one with `ANALYTICS_PROVIDER`. The variables are read on the server, so a single Docker image can be configured when the container starts.

Several providers can be listed, comma-separated, and every event is reported to each of them. That is how to try a new service next to the one you already use, or to watch what is sent while keeping the real one:

```.env
ANALYTICS_PROVIDER=plausible,umami
```

#### `console` — see what would be reported

Logs every event to the browser console and sends nothing anywhere. Useful while developing, and the shortest example of what a provider looks like.

```.env
ANALYTICS_PROVIDER=console
```

#### `plausible`

Reports to [Plausible](https://plausible.io), a privacy-friendly, cookie-free analytics service. No extra dependency is installed: the provider is a script tag and a function call.

```.env
ANALYTICS_PROVIDER=plausible
PLAUSIBLE_DOMAIN=your-domain.com
```

For a self-hosted Plausible instance, point at it with `PLAUSIBLE_HOST`:

```.env
PLAUSIBLE_HOST=https://plausible.your-domain.com
```

Ad blockers drop requests to known analytics hosts. To avoid that, serve the script and the event endpoint from your own origin by adding [rewrites](https://nextjs.org/docs/app/api-reference/config/next-config-js/rewrites) in `next.config.mjs` and pointing the provider at them:

```.env
PLAUSIBLE_SCRIPT_URL=/js/script.manual.js
PLAUSIBLE_API_URL=/proxy/api/event
```

#### `umami`

Reports to [Umami](https://umami.is), a privacy-friendly, cookie-free analytics service that is open source and runs on PostgreSQL if you self-host it. Like the Plausible provider, it is a script tag and a function call: no dependency is installed. Umami's tracker would also send the page title and same-origin referrers, which on group pages carry the group name and possibly a group ID; the provider drops both.

```.env
ANALYTICS_PROVIDER=umami
UMAMI_WEBSITE_ID=your-website-id
```

The script is loaded from Umami Cloud by default. For a self-hosted instance, point at its script:

```.env
UMAMI_SCRIPT_URL=https://umami.your-domain.com/script.js
```

To serve the script and the event endpoint from your own origin (see the Plausible section for why), add the rewrites and tell the tracker where events go — `UMAMI_HOST_URL` is the base the tracker appends `/api/send` to:

```.env
UMAMI_SCRIPT_URL=/js/umami.js
UMAMI_HOST_URL=/proxy/umami
```

```js
// next.config.mjs — with your own instance in place of cloud.umami.is if you self-host
async rewrites() {
  return [
    { source: '/js/umami.js', destination: 'https://cloud.umami.is/script.js' },
    { source: '/proxy/umami/api/send', destination: 'https://cloud.umami.is/api/send' },
  ]
},
```

#### What is reported

Pageviews for a handful of pages, and one event per significant action: creating and updating a group, creating, updating and deleting an expense, attaching a document, scanning a receipt, and exporting expenses.

**Group and expense IDs are never sent.** They are the capability to read someone's group, so `/groups/<id>/expenses` is reported as `/groups/[groupId]/expenses`. Anonymization happens in one place, `anonymizePath` in `src/lib/analytics/`, between the call sites and every provider, and the event types forbid properties that are not explicitly declared — so leaking an ID is a compile error rather than a review question.

Pages are tracked explicitly, with `<TrackPage path="…" />`. A new route reports nothing until someone adds it, which keeps that a deliberate decision.

This is unrelated to the group activity log (the _Activity_ tab), which is stored in your own database and is a product feature rather than analytics.

#### Adding a provider

Providers live in `src/lib/analytics/providers/`. Copy `console.tsx`, then register the new one in three places: `provider-ids.ts`, `registry.ts`, and `config.ts` (to map its environment variables to options). The last two are type-checked against the first, so `npm run check-types` tells you exactly what is missing.

A provider supplies a transport — where events go — and optionally a `Script` component if it needs to load an SDK.

## License

MIT, see [LICENSE](./LICENSE).
