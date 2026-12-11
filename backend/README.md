# Resume Rewriter Backend

This Express service provides the APIs used by the Next.js frontend in the
repository root for login, session validation, custom-template management,
resume rewriting, and ATS analysis. The frontend calls same-origin `/api/...`
paths; nginx forwards them to this service without stripping the `/api`
prefix. Next.js API route handlers are not used.

## Backend structure

```text
backend/
|-- src/
|   |-- config/                       # Database connection configuration
|   |-- controllers/                  # HTTP request handlers
|   |-- middleware/                   # Authentication, uploads, and errors
|   |-- routes/                       # Express API route registration
|   |-- services/                     # Resume, ATS, and template logic
|   |-- utils/                        # Shared backend utilities
|   |-- app.js                        # Express app and route mounting
|   '-- server.js                     # Startup, initialization, and listen
|-- test/                             # Backend automated tests
|-- Dockerfile                        # Render Docker image
|-- Dockerfile.dockerignore
|-- .npmrc
|-- .env.example
|-- package.json
|-- package-lock.json
'-- README.md
```

## Requirements

- Node.js 22.23.2 or newer
- npm

## Install and run locally

From the repository root:

```powershell
Copy-Item backend\.env.example backend\.env
cd backend
npm ci
```

The server listens on `0.0.0.0` and uses port `5000` by default. Set `PORT` to
override it. Express login uses MongoDB-backed users and requires `JWT_SECRET`.
On first startup, when no administrator exists, `INITIAL_ADMIN_EMAIL` and
`INITIAL_ADMIN_PASSWORD` are required to create the initial administrator.
The backend initializes its own custom-template catalog at startup, using its
configured storage path.

Replace the MongoDB URI placeholder in `.env` with your local or Atlas
connection string, and set the other variables listed in the Environment
variables section. Never commit the populated `.env` file. Start the
development server:

```powershell
node --env-file=.env --watch src/server.js
```

Or set the environment variables in your shell and run `npm run dev`. Do not
commit `.env`. Never put backend secrets in `NEXT_PUBLIC_*` variables.

## Health check

With the service running, request:

```powershell
Invoke-RestMethod http://localhost:5000/health
```

This is the liveness endpoint and remains available independently of database
readiness. To check whether the backend can serve database-dependent requests,
request:

```powershell
Invoke-WebRequest http://localhost:5000/health/ready
```

The readiness endpoint returns `200` with
`{"status":"ready","service":"resume-rewriter-backend"}` when MongoDB is
connected and custom-template storage is readable and writable, including the
configured default template file when a default is set. Otherwise it returns
`503` with
`{"status":"not_ready","service":"resume-rewriter-backend"}`. It does not expose
connection details or filesystem paths.

The liveness endpoint returns:

```json
{
  "status": "ok",
  "service": "resume-rewriter-backend"
}
```

For a local CORS preflight check:

```powershell
curl.exe -i -X OPTIONS http://localhost:5000/api/login `
  -H "Origin: http://localhost:3000" `
  -H "Access-Control-Request-Method: POST" `
  -H "Access-Control-Request-Headers: authorization,content-type"
```

The development server allows `http://localhost:3000`. Same-origin requests
through nginx do not require production CORS. Set `FRONTEND_ORIGINS` to a
comma-separated list of exact origins only when browser clients must access
the backend directly from a different origin. Production does not use wildcard
CORS.

## Authentication endpoints

`POST /api/login` accepts JSON:

```json
{
  "email": "your-login-email@example.com",
  "password": "your-password"
}
```

Successful login returns `200` with `{ "token": "..." }`. The email is
normalized to lowercase and looked up in MongoDB; passwords are verified
against bcrypt hashes and inactive accounts are rejected. Missing or malformed
credentials return `400`; unknown email, incorrect password, and inactive
accounts return the same generic `401` JSON error. Database failures return a
sanitized JSON `500`, not an invalid-credentials response. Tokens retain the
HS256 algorithm, contain only the user's email in the `sub` claim, and expire
after one hour. Protected requests also verify that the account still exists
and is active.

The initial administrator is created only when the database contains no admin.
Its password is bcrypt-hashed before storage; subsequent starts do not replace
the existing admin password. The bootstrap password must be at least 12
characters and no more than 72 UTF-8 bytes. Bootstrap configuration is not
returned by any API.

`GET /api/auth/me` requires an `Authorization: Bearer <token>` header. A valid
token returns `{ "user": { "email": "...", "role": "..." } }`; missing,
invalid, expired, deleted-user, and inactive-user tokens return `401` JSON
errors. The password hash is never returned.

## User settings

`GET /api/settings` and `PUT /api/settings` require an
`Authorization: Bearer <token>` header. The API stores only the signed-in
user's AI provider preference (`gemini` or `chatgpt`), defaults to Gemini when
no preference has been saved, and derives ownership from the authenticated
user rather than a client-supplied ID. For example:

```json
{
  "modelPreference": "chatgpt"
}
```

Provider credentials, prompts, and global provider configuration remain
backend environment/service configuration and are not stored in user settings.

Run the backend test suite with:

```powershell
npm test
```

## Resume rewriting

`POST /api/new-resume-rewrite` requires `Authorization: Bearer <token>` and
`multipart/form-data`. Accepted fields are:

| Field | Values | Requirement |
| --- | --- | --- |
| `inputType` | `file` or `text` | Defaults to `file` |
| `file` | PDF, DOC, or DOCX upload | Required when `inputType=file`; maximum 5 MiB |
| `text` | Resume text | Required when `inputType=text`; minimum 200 characters |
| `templateOption` | `1`, `2`, or `custom` | Required |
| `modelOption` | `gemini` or `chatgpt` | Required |
| `customTemplateId` | Saved template UUID | Required for a saved custom template |
| `customTemplate` | DOCX or PDF upload | Optional one-off custom template for compatibility |

The success response is JSON containing `data`, Base64 DOCX `file`, and
`fileName`. Custom-template responses also contain `fallbackUsed`,
`requestedTemplate`, `usedTemplate`, and `fallbackReason`. A selected custom
template and its configured default are loaded together from the backend
storage snapshot for that request.

The endpoint uses backend JWT authentication. Set `GOOGLE_API_KEY` or
`OPENAI_API_KEY` for the provider selected by the request. Provider prompts,
provider-specific model configuration, and credentials remain in the backend;
the user's provider choice is read from `/api/settings`. Credentials must
never be exposed through `NEXT_PUBLIC_*` variables. Automated tests inject
provider dependencies and do not call live AI services.

## ATS analysis

`POST /api/ats` requires an Express-issued
`Authorization: Bearer <token>` and `multipart/form-data` containing a `file`
PDF and a non-blank `jd` job description. PDFs are processed in memory; the
ATS endpoint does not persist uploaded resumes. The file must have a `.pdf`
extension, `application/pdf` MIME type, and a PDF signature. Uploads are
limited to 5 MiB.

Success preserves the existing response shape:
`{ "data": { "name", "jobDescriptionMatch", "candidateSummary",
"experienceAssessment", "missingKeywords", "matchingKeyword" } }`.
Missing fields return 400, oversized uploads return 413, unsupported file
types return 415, invalid or unreadable PDFs and invalid model output return
422, provider failures return 502, and Gemini timeouts return 504. Unexpected
errors return 500. The ATS analysis uses `GOOGLE_API_KEY`, Gemini
`gemini-1.5-pro`, and temperature `0`; the API key is read only from the
backend environment.

PDF text extraction uses `pdfreader.parseBuffer()`. The backend pins the
compatible `pdfreader` release and overrides its `pdf2json` dependency to
4.1.1 to avoid vulnerable bundled XML parsing code. This parser version
requires Node.js 22.23.2 or newer.

### PDF-to-DOCX conversion and Docker

Custom PDF templates are converted with `pdf2docx==0.5.13`, installed from the
repository-root `requirements.txt`. PyPI metadata for that release requires
Python 3.10 or newer; the Dockerfile uses Node 22 on Debian Bookworm and its
Python 3.11 runtime. `PDF_TO_DOCX_PYTHON` is set to the image's virtual
environment. The `pdf2docx` project is no longer actively maintained, so
conversion behavior must be validated against representative PDFs.

Build from the repository root so the backend code, Python requirements, and
unchanged default-template seed asset are available:

```powershell
docker build -f backend/Dockerfile -t resume-rewriter-backend .
```

The image includes OpenCV/PyMuPDF runtime libraries. A successful image build
does not by itself prove a PDF conversion succeeds; test the converter inside
the built image before relying on PDF-template support. See the Render
configuration below when deploying this Docker image.

## Custom Template Master

The backend stores uploaded template files under `TEMPLATE_STORAGE_DIR` and
stores their metadata in MongoDB. Locally, if unset, the file directory
defaults to `backend/storage/custom-templates`, independent of the current
working directory. At startup, the backend imports any existing `metadata.json`
records into MongoDB using their existing IDs and file references. The import
is idempotent and does not overwrite existing MongoDB template records or
delete or rewrite `metadata.json`; the JSON file is retained as a migration
source, not used for ongoing metadata operations. Template file bytes remain on
the configured persistent disk. The existing Next.js storage directory is not
read, moved, or changed by this migration.

On Render, attach a persistent disk to the backend service and set
`TEMPLATE_STORAGE_DIR` to a directory on its mount path (for example,
`/var/data/custom-templates`). Render's ordinary filesystem is not persistent;
do not omit this setting for production template data. A MongoDB state
document stores the single default-template ID, and a unique index prevents
duplicate template IDs. Default changes are atomic state updates. The
metadata-operation queue is process-local and filesystem operations are not
coordinated across processes, so run one backend instance for this storage
implementation.

The initial seed remains at
`assets/default-template/Resume_Template.docx` in the repository. The backend
reads it at startup and copies it into configured storage only when needed.
Initialization preserves an existing valid default, recognizes existing seed
metadata to avoid duplicates, and makes the seed default only when no existing
default file is available. `INITIAL_DEFAULT_TEMPLATE_FILENAME` can select
another DOCX in that same repository asset directory; it cannot specify a path.

All template endpoints require `Authorization: Bearer <token>`:

| Method and path | Request | Success response |
| --- | --- | --- |
| `GET /api/custom-templates` | None | `{ defaultTemplateId, templates }`; each template has `isDefault`. |
| `POST /api/custom-templates` | Multipart `name` and `file` | `201 { template }`; accepts DOCX/PDF up to 5 MiB. |
| `GET /api/custom-templates/:templateId` | UUID path parameter | Original bytes with matching DOCX/PDF content type and attachment headers. |
| `DELETE /api/custom-templates/:templateId` | UUID path parameter | `{ message, template }`; returns `409` for the current default. |
| `PUT /api/custom-templates/default` | JSON `{ "templateId": "..." }` | `{ defaultTemplateId, template }`; rejects unusable files before changing the default. |

DOCX uploads must be valid ZIP archives containing `word/document.xml`. PDF
uploads must contain a `%PDF-` signature in the first 1 KiB. File extension
and MIME type must agree. Stored filenames are generated UUIDs; the upload's
filename is never used as a storage path. The default ID is stored once in
MongoDB state and is reflected as `isDefault` in the API catalog.

## Environment variables

| Variable | Purpose | Required |
| --- | --- | --- |
| `PORT` | Listening port; defaults to `5000` locally; Render supplies it | No locally |
| `MONGODB_URI` | MongoDB Atlas or self-managed cluster connection URI | Yes |
| `JWT_SECRET` | HS256 token signing and verification | Yes |
| `INITIAL_ADMIN_EMAIL`, `INITIAL_ADMIN_PASSWORD` | Create the first admin only when no administrator exists | Required for first bootstrap |
| `TEMPLATE_STORAGE_DIR` | Persistent uploaded template files; defaults locally as described above | Yes for Render persistence |
| `FRONTEND_ORIGINS` | Comma-separated exact browser origins for cross-origin access | No for same-origin nginx |
| `INITIAL_DEFAULT_TEMPLATE_FILENAME` | Optional seed filename inside `assets/default-template/` | No |
| `GOOGLE_API_KEY` | Gemini provider for ATS and Gemini rewrite features | Required for ATS or Gemini features |
| `OPENAI_API_KEY` | OpenAI provider for ChatGPT rewrite features | Required when selected |
| `PDF_TO_DOCX_PYTHON` | Optional Python executable override for PDF custom-template conversion; set by the Dockerfile | No if the default Python executable has the requirements installed |

Render supplies `PORT`; configure `MONGODB_URI`, `JWT_SECRET`, and the
first-admin bootstrap values in the backend environment. Do not commit secret
values.

## Render Docker deployment

Use these settings to deploy the current Docker image as a Render Web Service.
These instructions are for the Docker runtime, not a native Node service.

### 1. Create the Render service

- **Runtime:** Docker.
- **Root Directory:** leave blank so the repository root is the build context.
- **Dockerfile Path:** `backend/Dockerfile`.
- **Build Command and Start Command:** leave unset. The Dockerfile installs
  backend dependencies and starts the server with its `CMD`.

Do not set the Root Directory to `backend` for this Docker service. The
Dockerfile copies `requirements.txt` and the default template from the
repository root, as well as files under `backend/`.

### 2. Attach persistent storage

Attach a persistent disk mounted at `/var/data` and set
`TEMPLATE_STORAGE_DIR=/var/data/custom-templates`. The disk stores uploaded
templates and their metadata across deploys. Keep the service at one instance:
filesystem metadata writes use a process-local queue and are not coordinated
across instances.

### 3. Configure environment variables

Set these backend environment variables in Render:

- `JWT_SECRET` for token signing and verification.
- `INITIAL_ADMIN_EMAIL` and `INITIAL_ADMIN_PASSWORD` to bootstrap the first
  administrator. Existing administrator credentials are never reset by
  restarts.
- `MONGODB_URI` for the MongoDB cluster.
- `FRONTEND_ORIGINS` only when browser clients access the backend from a
  different origin. Same-origin production traffic through nginx does not
  require this setting. If required, use exact comma-separated origins; do not
  use a wildcard.
- `TEMPLATE_STORAGE_DIR` to `/var/data/custom-templates`.
- `GOOGLE_API_KEY` for ATS and Gemini features.
- `OPENAI_API_KEY` when ChatGPT rewrite features are used.

Render supplies `PORT`; the server binds to `0.0.0.0`. The Dockerfile sets
`NODE_ENV=production` and `PDF_TO_DOCX_PYTHON` for its virtual environment, so
those do not need to be configured separately. Leave
`INITIAL_DEFAULT_TEMPLATE_FILENAME` unset to use the bundled
`Resume_Template.docx`; the Dockerfile only copies that default seed asset.

Configure secret values in Render's environment settings only. Do not commit
secrets or place backend secrets in `NEXT_PUBLIC_*` variables. Authentication
secrets are used by the backend only.

### 4. Deploy and verify

Render builds the image using the repository root as its context and
`backend/Dockerfile` as the Dockerfile; the local build command above can be
used to validate that layout. After Render deploys the service, request
`https://<render-service>/health` to verify liveness and
`https://<render-service>/health/ready` to verify database readiness. When
using nginx, route `/health` and `/health/ready` to this backend along with
`/api/`; see the repository's `nginx.conf.example`. No Render deployment has
been performed by these instructions.
