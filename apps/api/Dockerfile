# API image (NestJS). Build from the repository root:
#   docker build -f apps/api/Dockerfile -t clinic-api .
FROM node:22-bookworm-slim AS build
ENV COREPACK_HOME=/opt/corepack
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate \
 && apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/prisma.config.ts apps/api/
# The schema is needed during install (postinstall runs prisma generate).
COPY apps/api/prisma apps/api/prisma
RUN pnpm install --frozen-lockfile --filter api... --filter @clinic/shared
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @clinic/shared build \
 && pnpm --filter api exec prisma generate \
 && pnpm --filter api build

FROM node:22-bookworm-slim
ENV NODE_ENV=production COREPACK_HOME=/opt/corepack
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssl && rm -rf /var/lib/apt/lists/*
COPY --from=build /opt/corepack /opt/corepack
RUN corepack enable
COPY --from=build --chown=node:node /app /app
USER node
WORKDIR /app/apps/api
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Migrations run separately (see docker-compose.prod.yml "migrate" service).
CMD ["node", "dist/main.js"]
