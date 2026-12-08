# Practice image foundation. CI checks `pnpm build` and does not build or push this image.
# No secrets belong in the image. Operator values stay in the environment.

FROM node:22-bookworm

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 python3-venv \
  && rm -rf /var/lib/apt/lists/*

ENV PNPM_HOME="/pnpm"
ENV COREPACK_HOME="/opt/corepack"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@10.33.4 --activate

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps ./apps
COPY packages ./packages
COPY catalog ./catalog
COPY scripts ./scripts

RUN pnpm install --frozen-lockfile \
  && pnpm build \
  && pnpm gateway:prepare \
  && mkdir -p /app/data \
  && chown -R node:node /app/data /opt/corepack

USER node

EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8787/healthz').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["pnpm", "--filter", "@ama/api", "start"]
