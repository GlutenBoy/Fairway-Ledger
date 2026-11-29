# ---- Build Stage ----
FROM node:22-bookworm-slim AS builder

WORKDIR /app

# Build tools in case better-sqlite3 needs to compile from source for host arch
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    make \
    g++ \
    && rm -rf /var/lib/apt/lists/*

COPY package.json ./
RUN npm install

COPY index.html tsconfig.json vite.config.ts server.ts ./
COPY server ./server
COPY src ./src

RUN npm run build && npm prune --omit=dev

# ---- Production Runtime Stage ----
FROM node:22-bookworm-slim AS runner

WORKDIR /app

ENV NODE_ENV=production \
    PORT=1717 \
    DATA_DIR=/app/data

LABEL org.opencontainers.image.title="Fairway Ledger" \
      org.opencontainers.image.description="Self-hosted golf scorekeeper, SQLite ledger, and strokes gained analytics" \
      net.unraid.docker.webui="http://[IP]:[PORT:1717]/"

COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/server.ts ./server.ts
COPY --from=builder /app/server ./server
COPY --from=builder /app/src/types ./src/types
COPY --from=builder /app/src/utils ./src/utils

RUN mkdir -p /app/data

VOLUME ["/app/data"]

EXPOSE 1717

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 1717) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server.ts"]
