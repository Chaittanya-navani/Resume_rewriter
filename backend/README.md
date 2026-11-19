# Resume Rewriter Backend

This Express service provides the APIs used by the Next.js frontend in the
repository root for login, session validation, custom-template management,
resume rewriting, and ATS analysis. Legacy Next.js API route implementations
remain under `app/api/`, but the current frontend uses Express for these
features.

## Backend structure

```text
backend/
|-- src/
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
cd backend
npm ci
```

The server listens on `0.0.0.0` and uses port `5000` by default. Set `PORT` to
override it. Login requires `EMAIL`, `PASSWORD`, and `JWT_SECRET`. The backend
initializes its own custom-template catalog at startup, using its configured
storage path.

Set the variables listed in the Environment variables section in your shell or
in a local `backend/.env` file, then start the development server:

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

Expected JSON:

```json
{
  "status": "ok",
  "service": "resume-rewriter-backend"
}
```

For a local CORS preflight check:

```powershell
curl.exe -i -X OPTIONS http://localhost:5000/health `
  -H "Origin: http://localhost:3000" `
  -H "Access-Control-Request-Method: POST" `
  -H "Access-Control-Request-Headers: authorization,content-type"
```

The development server allows `http://localhost:3000`. Set
`FRONTEND_ORIGINS` to a comma-separated list of exact frontend origins for
other environments. Production does not use wildcard CORS.

## Authentication endpoints

`POST /api/login` accepts JSON:

```json
{
  "email": "your-login-email@example.com",
  "password": "your-password"
}
```

Successful login returns `200` with `{ "token": "..." }`. Missing or malformed
credentials return `400`; incorrect credentials return `401`; missing backend
authentication configuration returns a generic `500` JSON error. Tokens
contain only the configured email as the subject and expire after one hour.

`GET /api/auth/me` requires an `Authorization: Bearer <token>` header. A valid
token returns `{ "user": { "email": "..." } }`; missing, invalid, and expired
tokens return `401` JSON errors.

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
`OPENAI_API_KEY` for the provider selected by the request. Provider prompts
and model settings are kept in the backend rewrite service; credentials must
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

The backend stores uploaded templates and `metadata.json` under
`TEMPLATE_STORAGE_DIR`. Locally, if unset, the directory defaults to
`backend/storage/custom-templates`, independent of the current working
directory. This directory is ignored by Git. The existing Next.js storage
directory is not read, moved, or changed by this migration.

On Render, attach a persistent disk to the backend service and set
`TEMPLATE_STORAGE_DIR` to a directory on its mount path (for example,
`/var/data/custom-templates`). Render's ordinary filesystem is not persistent;
do not omit this setting for production template data. The metadata write
queue is process-local, so run one backend instance for this filesystem
storage implementation. Multiple instances do not have cross-process locking
or consistency guarantees.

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
filename is never used as a storage path. Exactly one default ID is recorded
in version-2 metadata.

## Environment variables

| Variable | Purpose | Required |
| --- | --- | --- |
| `PORT` | Listening port; defaults to `5000` locally; Render supplies it | No locally |
| `EMAIL`, `PASSWORD`, `JWT_SECRET` | Backend login and JWT authentication | Yes for login |
| `TEMPLATE_STORAGE_DIR` | Template metadata and upload storage; defaults locally as described above | Yes for Render persistence |
| `FRONTEND_ORIGINS` | Comma-separated exact browser origins | Yes for production CORS |
| `INITIAL_DEFAULT_TEMPLATE_FILENAME` | Optional seed filename inside `assets/default-template/` | No |
| `GOOGLE_API_KEY` | Gemini provider for ATS and Gemini rewrite features | Required for ATS or Gemini features |
| `OPENAI_API_KEY` | OpenAI provider for ChatGPT rewrite features | Required when selected |
| `PDF_TO_DOCX_PYTHON` | Optional Python executable override for PDF custom-template conversion; set by the Dockerfile | No if the default Python executable has the requirements installed |

Render supplies `PORT`; configure `EMAIL`, `PASSWORD`, and `JWT_SECRET` in the
backend environment before enabling login. Do not commit secret values.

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

- `EMAIL`, `PASSWORD`, and `JWT_SECRET` for login and token signing.
- `FRONTEND_ORIGINS` to the exact deployed Vercel frontend origin, such as
  `https://your-project.vercel.app`. Include each allowed origin exactly,
  comma-separated; do not use a wildcard.
- `TEMPLATE_STORAGE_DIR` to `/var/data/custom-templates`.
- `GOOGLE_API_KEY` for ATS and Gemini features.
- `OPENAI_API_KEY` when ChatGPT rewrite features are used.

Render supplies `PORT`; the server binds to `0.0.0.0`. The Dockerfile sets
`NODE_ENV=production` and `PDF_TO_DOCX_PYTHON` for its virtual environment, so
those do not need to be configured separately. Leave
`INITIAL_DEFAULT_TEMPLATE_FILENAME` unset to use the bundled
`Resume_Template.docx`; the Dockerfile only copies that default seed asset.

Configure secret values in Render's environment settings only. Do not commit
them to the repository or place backend secrets in `NEXT_PUBLIC_*` variables.

### 4. Deploy and verify

Render builds the image using the repository root as its context and
`backend/Dockerfile` as the Dockerfile; the local build command above can be
used to validate that layout. After Render deploys the service, request
`https://<render-service>/health` and confirm it returns the health-check JSON
documented above. Then deploy the frontend and verify that its exact origin is
allowed by `FRONTEND_ORIGINS`. No Render deployment has been performed by
these instructions.
