# Inventory Management System (IMS)

Inventory management system: track stock through a movement ledger, monitor low-stock alerts, and manage admin/staff access.

**Stack:** React, Vite and Tailwind on the front end; Node.js, Express and SQLite on the back end; JWT authentication (admin/staff); Vitest and Supertest for tests.

**Seeded accounts:** `admin@demo.com` or `staff@demo.com`, password `Demo@12345`.

## Features
- JWT sign-in with two roles: admin and staff
- Manage products and categories; search by name or SKU, filter results, and browse pages
- Stock in (IN), stock out (OUT), and post-count adjustments (ADJUST) with a required reason
- Low-stock alerts when `quantity <= min_quantity`
- Dashboard overview and movement history with type and date filters

## Permissions
| Action | admin | staff |
|---|:---:|:---:|
| View products, categories, history, and dashboard | ✅ | ✅ |
| Stock in and stock out | ✅ | ✅ |
| Adjust stock (ADJUST) | ✅ | ❌ |
| Add/edit products and add categories | ✅ | ❌ |
| Create accounts | ✅ | ❌ |

## Technology
React, Vite, TypeScript, Tailwind, TanStack Query · Node.js, Express, SQLite (better-sqlite3), zod · JWT, bcrypt · Vitest, Supertest

## Database
```mermaid
erDiagram
  users ||--o{ stock_movements : "created_by"
  categories ||--o{ products : "category_id"
  products ||--o{ stock_movements : "product_id"
  users {
    int id PK
    text email UK
    text name
    text role
    int is_active
  }
  categories {
    int id PK
    text name UK
  }
  products {
    int id PK
    text sku UK
    text name
    int quantity
    int min_quantity
    int is_active
  }
  stock_movements {
    int id PK
    int product_id FK
    text type
    int quantity_change
    int quantity_after
    text idempotency_key UK
    int created_by FK
  }
```

## Design decisions
- **Immutable ledger:** `stock_movements` is append-only; updates and deletes are blocked by a database trigger. Correct mistakes by creating a compensating movement.
- **Single stock update path:** only `recordMovement()` may change `products.quantity`, within one transaction that also writes to the ledger.
- **Two safeguards against negative stock:** `UPDATE ... WHERE quantity + delta >= 0` in code and `CHECK (quantity >= 0)` in the database.
- **Idempotency-Key:** retrying the same request (after a network failure or double-click) does not deduct stock twice.
- **Concurrency:** SQLite allows only one writer; `IMMEDIATE` transactions and WAL serialize writes.
- **Why SQLite:** it is sufficient for one warehouse and needs no separate server. Queries are contained in the repository layer, so moving to PostgreSQL requires changes only there.
- **Tests:** Supertest tests the API on SQLite `:memory:` through `createApp(db)`, including a reconciliation check for `SUM(quantity_change) = quantity`.

## Run with Docker
The image serves the web app and the API on one port (the API lives under `/api`).

If your npm registry is configured in an internal network (an authenticated `~/.npmrc`), pass it as a build secret. It is mounted only during the install step and is never copied into the image:
```bash
docker build --secret id=npmrc,src=$HOME/.npmrc -t ims:dev .
```
With the public npm registry:
```bash
docker build -t ims:dev .
```
Then start it:
```bash
docker run -d -p 3000:3000 --name ims ims:dev
```
Open <http://localhost:3000> and sign in as `admin@demo.com` / `Demo@12345`. Health check: `curl localhost:3000/health`.

The container seeds demo data when its database is empty. Mount a volume at `/data` to keep data between runs (`-v ims-data:/data`).

## Run locally
Node.js 22 is recommended.
```bash
npm install
export JWT_SECRET="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"
npm run seed
npm run dev          # API: http://localhost:3000
npm run dev:client   # Web: http://localhost:5173 (proxies /api to the API)
```
On Windows PowerShell, set the secret with `$env:JWT_SECRET = node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.

## Configuration
| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | HTTP port. |
| `DB_PATH` | `data/inventory.db` locally, `/data/app.db` in the image | SQLite database file. |
| `JWT_SECRET` | none locally (required, at least 32 characters); a development-only value in the image | Secret used to sign tokens. Always override it outside local development. |
| `AUTO_SEED` | unset locally, `1` in the image | When `1`, create demo data on startup if the database is empty. |
| `SEED_PASSWORD` | `Demo@12345` | Password for the seeded accounts. |
| `NODE_ENV` | unset locally, `production` in the image | Set to `production` to trust one proxy hop for client IPs. |
| `STATIC_DIR` | `client/dist` | Directory with the built web app to serve. |
| `LOGIN_RATE_LIMIT` | `20` | Maximum login attempts per IP every 15 minutes. |
| `CORS_ORIGIN` | empty (CORS disabled) | Comma-separated list of allowed front-end origins. |

## Running tests
```bash
npm test
```
Or in Docker, without installing anything locally:
```bash
docker build --secret id=npmrc,src=$HOME/.npmrc --target test .
```
(Omit `--secret` when using the public npm registry.)

## Code analysis
Analysis runs locally with `scripts/sonar-scan.sh` and needs only Docker and git. It runs the server tests with
coverage, then scans with the SonarQube scanner (`@sonar/scan`) in the same `node:22` container, using
`sonar-project.properties`. The first scan downloads a Java runtime into a Docker volume; later scans reuse it.
Coverage is measured for the server only; the client is still analysed for issues and duplication.

The script needs bash: macOS or Linux, or WSL or Git Bash on Windows.

- `SONAR_PROJECT_KEY` and `SONAR_ORGANIZATION` identify your team's SonarQube Cloud project (the script passes them to the scanner; they are not in `sonar-project.properties`). In GitHub Actions they are set as repository variables `SONAR_PROJECT_KEY` and `SONAR_ORGANIZATION`, and a scan token is set as the repository secret `SONAR_TOKEN`. For local scans, use a token of your own from SonarQube Cloud.
- Automatic analysis is turned off for the project and must stay off, otherwise scans from the script are rejected.
- Don't type the token itself on the command line, because that leaves it in your shell history. Read it without echo, or load it from a git-ignored file:
```bash
read -rs SONAR_TOKEN && export SONAR_TOKEN
export SONAR_PROJECT_KEY=<key> SONAR_ORGANIZATION=<org>
scripts/sonar-scan.sh
```
By default it analyses the current branch (`SONAR_BRANCH` overrides the branch name). For a pull request analysis, also set
`SONAR_PR_KEY` (the PR number), `SONAR_PR_BRANCH` and `SONAR_PR_BASE`. It prints the link to the analysis when done.

There is no CI workflow, so run the quality checks locally before you push:
```bash
npm run lint -w client
npm run typecheck -w server
npm test
npm run build -w client
```

## Documentation
- [API](docs/api-spec.md)
- [Inventory rules](docs/inventory-rules.md)

## Known limitations
- Tokens are stored in `sessionStorage` (more exposed to XSS than httpOnly cookies). A disabled or deleted account is rejected on its next API request, because `requireAuth` checks `users.is_active` on every request; the token itself still expires after one hour.
- The UI does not yet support changing passwords or disabling users.
- SQLite is suited to one warehouse and one server. Multiple warehouses or servers require PostgreSQL.
- Category names are case-sensitive.
- Batches/expiry dates, reserved stock, and incoming stock are not supported yet.

## Roadmap
Add batch and expiry tracking, reserved stock, multiple warehouses, PostgreSQL support, and httpOnly cookies for tokens.

## Attribution
Based on [nhokconpero123/inventory-management](https://github.com/nhokconpero123/inventory-management) by Long-Chau, used under the MIT license.
