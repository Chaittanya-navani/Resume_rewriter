# Resume Rewriter

Resume Rewriter is a monorepo with a Next.js frontend in `frontend/` and an
Express API in `backend/`. The frontend calls the Express API for
authentication, custom templates, resume rewriting, and ATS analysis.

## Decoupled architecture

The frontend and backend are independently deployable. This tree shows the
main source and deployment files; generated files and machine-local secrets
are omitted .

```text
ResumeRewriter/
|-- frontend/
|   |-- app/                          # Next.js App Router pages
|   |-- components/                   # Shared frontend UI
|   |-- lib/
|   |   |-- apiClient.mjs             # Express API client
|   |   '-- generatedResume.mjs       # DOCX preview/download helpers
|   |-- public/                       # Frontend static assets
|   |-- templates/                    # Legacy Next.js resume templates
|   |-- images/
|   |-- assets/default-template/
|   |   '-- Resume_Template.docx      # Retained legacy asset, not used by active APIs
|   |-- .env.example
|   |-- .eslintrc.json
|   |-- components.json
|   |-- instrumentation.js
|   |-- jsconfig.json
|   |-- next.config.mjs
|   |-- package.json
|   |-- package-lock.json
|   |-- postcss.config.mjs
|   '-- tailwind.config.js
|-- assets/
|   '-- default-template/
|       '-- Resume_Template.docx      # Backend Docker build's template seed
|-- backend/
|   |-- src/
|   |   |-- controllers/
|   |   |-- middleware/
|   |   |-- routes/
|   |   |-- services/
|   |   |-- utils/
|   |   |-- app.js
|   |   '-- server.js
|   |-- test/
|   |-- Dockerfile
|   |-- Dockerfile.dockerignore
|   |-- package.json
|   |-- package-lock.json
|   '-- README.md
|-- requirements.txt                  # PDF-to-DOCX Python dependency
|-- .dockerignore
|-- .gitignore
'-- README.md
```

## Requirements

- Node.js 22.23.2 or newer and npm.
- Python 3.10 or newer when running PDF custom-template conversion locally.

## Local development

Run the frontend from `frontend/`:

```powershell
cd frontend
npm ci
npm run dev
```

The frontend is available at `http://localhost:3000`. In development, the API
client defaults to `http://localhost:5000`. Copy `frontend/.env.example` to
`frontend/.env.local` if you need to set `NEXT_PUBLIC_API_BASE_URL` explicitly;
Next.js does not load `.env.example` automatically. Do not put backend secrets
in frontend environment files.

In a second terminal, start the backend:

```powershell
cd backend
npm ci
```

Set the backend environment variables documented in
[backend/README.md](./backend/README.md#environment-variables) in your shell
or a local `backend/.env` file, then run:

```powershell
node --env-file=.env --watch src/server.js
```

Alternatively, export the variables in your shell and use `npm run dev`. The
backend listens on `0.0.0.0:5000` by default and exposes a health check at
`http://localhost:5000/health`. Set `MONGODB_URI` in `backend/.env` before
starting the backend; see `backend/.env.example` for its placeholder format.
Application readiness is available at `http://localhost:5000/health/ready`. It
requires MongoDB connectivity and readable/writable custom-template storage
(including the configured default template file, when a default is configured).
Do not commit `.env` files or put backend secrets in `NEXT_PUBLIC_*` variables.

Install the root Python requirements when local PDF template conversion is
needed:

```powershell
python -m pip install -r requirements.txt 
```

Set `PDF_TO_DOCX_PYTHON` if the Python executable with `pdf2docx` installed
is not the platform default. The backend's custom-template files and metadata
are stored under `backend/storage/custom-templates` by default.

## Express API

The active frontend API calls use the Express service:

| Purpose | Endpoint |
| --- | --- |
| Login | `POST /api/login` |
| Validate session | `GET /api/auth/me` |
| AI model preference | `GET/PUT /api/settings` |
| Custom templates | `GET/POST /api/custom-templates`, `GET/DELETE /api/custom-templates/:templateId`, `PUT /api/custom-templates/default` |
| Resume rewriting | `POST /api/new-resume-rewrite` |
| ATS analysis | `POST /api/ats` |

Login returns an Express JWT. The identity, template, rewrite, and ATS
endpoints require that token as a Bearer token. See the backend README for
request fields, response formats, validation, and error behavior.

## Checks

From `frontend/`:

```powershell
npm ci
npm run lint
npm run build
node --test
```

Run the backend test suite from `backend/`:

```powershell
npm test
```

## Deployment

The frontend and backend are deployed as separate services. Deploy the backend
first, then configure the frontend with its public service URL.

### 1. Deploy the backend to Render

Create a Render Web Service using the Docker runtime. Keep the Root Directory
blank (repository root), set Dockerfile Path to `backend/Dockerfile`, and leave
the Render Build and Start commands unset. Attach a persistent disk mounted at
`/var/data` and configure `TEMPLATE_STORAGE_DIR` as
`/var/data/custom-templates`.

Configure `MONGODB_URI`, backend secrets, and provider keys in Render's
environment settings. Set `FRONTEND_ORIGINS` to the exact Vercel frontend
origin. See the backend
[Render deployment checklist](./backend/README.md#render-docker-deployment)
for the complete settings and environment variable list.

After deployment, verify liveness at `https://<render-service>/health` and
application readiness, including MongoDB and custom-template storage, at
`https://<render-service>/health/ready`.

### 2. Deploy the frontend to Vercel

Set the Vercel project Root Directory to `frontend`. Use `npm run build` as
the build command (or allow Vercel to detect it). Set
`NEXT_PUBLIC_API_BASE_URL` to the Render service origin, without an `/api`
suffix. This is a public URL, not a secret.

Legacy Next.js API handlers under `frontend/app/api/` are retired and return
HTTP 410. Login, session validation, custom-template management, resume
rewriting, and ATS requests from the active frontend use the Express backend
configured by `NEXT_PUBLIC_API_BASE_URL`. Template files are stored by the
Express backend on its configured persistent disk; the Vercel filesystem is
not used for active template storage.

### 3. Verify the integration

Confirm that the deployed frontend origin exactly matches an entry in
`FRONTEND_ORIGINS`, then test login/session validation, custom-template
management, resume rewriting, and ATS analysis. Keep the backend at one
instance while it uses local filesystem storage. No deployment is performed
by these instructions.
