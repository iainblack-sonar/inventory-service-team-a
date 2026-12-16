# syntax=docker/dockerfile:1.7
# Build with the internal npm registry config (if you need it):
#   docker build --secret id=npmrc,src=$HOME/.npmrc -t ims:dev .

# Debian bookworm images throughout so the compiled better-sqlite3 binary matches at runtime.
FROM node:22-bookworm AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY client/package.json client/
RUN --mount=type=secret,id=npmrc,target=/root/.npmrc,required=false npm ci

# Production-only dependencies (compiled in a full image, copied into the slim runtime).
FROM node:22-bookworm AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY client/package.json client/
RUN --mount=type=secret,id=npmrc,target=/root/.npmrc,required=false npm ci --omit=dev

# Run with: docker build --target test .
FROM deps AS test
COPY . .
RUN npm test

FROM deps AS build
COPY . .
RUN npm run build -w client

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    DB_PATH=/data/app.db \
    AUTO_SEED=1 \
    SEED_PASSWORD=Demo@12345 \
    JWT_SECRET=dev-only-secret-change-me-0123456789abcdef \
    STATIC_DIR=/app/client/dist
COPY package.json ./
COPY client/package.json client/
COPY server/ server/
COPY --from=prod-deps /app/node_modules node_modules/
COPY --from=build /app/client/dist client/dist/
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 3000
CMD ["npm","start","-w","server"]
