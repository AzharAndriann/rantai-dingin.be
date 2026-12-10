FROM oven/bun:1.3.11-debian
WORKDIR /app
# Prisma 6 engines require OpenSSL. Bun runs the Prisma CLI directly.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun --bun node_modules/prisma/build/index.js generate
ENV NODE_ENV=production
EXPOSE 3000
CMD ["sh", "-c", "bun --bun node_modules/prisma/build/index.js migrate deploy && bun src/server.ts"]
