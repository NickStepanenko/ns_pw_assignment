# NS PW Assignment

Next.js App Router starter with TypeScript, Ant Design, PostgreSQL, Prisma ORM,
and the Vercel AI SDK.

## Requirements

- Node.js 26 (the exact setup version is in `.nvmrc`) and npm. Node.js 24.11+
  on the 24.x line is also supported.
- Docker with Docker Compose for the local PostgreSQL database.

## Run locally

```bash
cp .env.example .env
npm ci
npm run db:up
npm run dev
```

Open [localhost:3000](http://localhost:3000). Dependencies and `.env` are already
set up in the initial local checkout; the commands above also work for a fresh clone.

PostgreSQL 18 runs in its own Docker container on `127.0.0.1:5433`, with a named
volume for database storage. Port 5433 avoids the other local project using 5432.
The credentials in `.env.example` are for local development only. If you change
them or the port, update `DATABASE_URL` to match. `.env` is ignored by Git.

Visit [`/api/health`](http://localhost:3000/api/health) to check a real database
query through Prisma. It returns HTTP 200 when connected, or HTTP 503 when the
database is unavailable.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the development server |
| `npm run build` | Generate Prisma Client and build for production |
| `npm start` | Serve the production build |
| `npm run lint` | Run ESLint |
| `npm run typecheck` | Generate types and check TypeScript |
| `npm run db:up` | Start PostgreSQL and wait until it is ready |
| `npm run db:down` | Stop PostgreSQL, retaining its data volume |
| `npm run db:validate` | Validate the Prisma schema |
| `npm run db:generate` | Regenerate Prisma Client |
| `npm run db:migrate -- --name <name>` | Create and apply a development migration |
| `npm run db:deploy` | Apply committed migrations in a deployed environment |
| `npm run db:studio` | Open Prisma Studio |

## Database

The initial Prisma schema intentionally has no application models. Add models to
`prisma/schema.prisma`, then run:

```bash
npm run db:migrate -- --name init
npm run db:generate
```

Commit the resulting `prisma/migrations` files. The generated client in
`src/generated/prisma` is ignored and recreated during installation and builds.
Use `getPrisma()` from `src/lib/prisma.ts` in server code; it reuses a single
connection pool across requests and development hot reloads.

Prisma is pinned to the stable 7.x release, with matching client and PostgreSQL
adapter versions. No database connection is needed to install dependencies or
build the application.

A scoped npm override keeps Prisma's `effect` dependency on 3.22.6 to address
[GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw).

## Vercel AI SDK

`ai`, `@ai-sdk/react`, and `zod` are installed. The AI SDK includes the Vercel AI
Gateway provider. Add your own `AI_GATEWAY_API_KEY` to `.env` before making AI
requests. Keep the key in server code; never prefix it with `NEXT_PUBLIC_`.

Use `generateText` or `streamText` from `ai` in server code, and `useChat` from
`@ai-sdk/react` when adding a chat UI. Select a model through Vercel AI Gateway
when implementing your feature. No AI endpoint or paid AI requests are included
in this starter.

## Project layout

```text
src/app/                  App Router pages and API routes
src/app/api/health/        Database connection check
src/lib/prisma.ts         Server-only Prisma client
prisma/schema.prisma      Database models
prisma.config.ts          Prisma CLI and environment configuration
compose.yaml              Local PostgreSQL service
.env.example              Environment variable template
```

Ant Design's `AntdRegistry` is configured in `src/app/layout.tsx` to include
component styles in the server-rendered page.

## Documentation

- [Next.js](https://nextjs.org/docs)
- [Ant Design with Next.js](https://ant.design/docs/react/use-with-next/)
- [Prisma ORM 7](https://www.prisma.io/docs/orm/v7)
- [Vercel AI SDK with Next.js](https://ai-sdk.dev/docs/getting-started/nextjs-app-router)
