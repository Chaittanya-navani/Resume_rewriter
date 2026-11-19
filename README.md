# Resume Rewriter

Resume Rewriter is a monorepo with a Next.js frontend at the repository root
and an Express API in `backend/`. The frontend calls the Express API for
authentication, custom templates, resume rewriting, and ATS analysis.

## Repository layout

- `app/` — Next.js App Router pages and layouts.
- `app/api/` — legacy Next.js API route implementations retained in the
  repository; the current frontend uses Express for the migrated API calls.
- `components/` and `lib/` — frontend UI and shared helpers, including the
  Express API client.
- `backend/` — Express routes, controllers, middleware, services, tests, and
  Dockerfile.
- `assets/default-template/Resume_Template.docx` — initial custom-template
  seed used by the backend.
- `requirements.txt` — Python dependency for PDF-to-DOCX template conversion.

## Requirements

- Node.js 22.23.2 or newer and npm.
- Python 3.10 or newer when running PDF custom-template conversion locally.

## Local development

Run the frontend from the repository root:

```powershell
npm ci
npm run dev
```

The frontend is available at `http://localhost:3000`. In development, the API
client defaults to `http://localhost:5000`. The root `.env.example` records
that local URL; Next.js does not load `.env.example` automatically. Set
`NEXT_PUBLIC_API_BASE_URL` in the frontend environment only when using a
different backend URL.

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
`http://localhost:5000/health`. Do not commit `.env` files or put backend
secrets in `NEXT_PUBLIC_*` variables.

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
| Custom templates | `GET/POST /api/custom-templates`, `GET/DELETE /api/custom-templates/:templateId`, `PUT /api/custom-templates/default` |
| Resume rewriting | `POST /api/new-resume-rewrite` |
| ATS analysis | `POST /api/ats` |

Login returns an Express JWT. The identity, template, rewrite, and ATS
endpoints require that token as a Bearer token. See the backend README for
request fields, response formats, validation, and error behavior.

## Checks

From the repository root:

```powershell
npm run lint
npm run build
```

Run the backend test suite from `backend/`:

```powershell
npm test
```

## Deployment

Deploy the Next.js frontend from the repository root to Vercel and set
`NEXT_PUBLIC_API_BASE_URL` to the Render backend service URL (the origin, with
no `/api` suffix). Configure the backend's `FRONTEND_ORIGINS` with the exact
Vercel frontend origin.

The backend Docker and Render configuration, persistent storage requirements,
and deployment command are documented in
[backend/README.md](./backend/README.md#render-docker-deployment).
