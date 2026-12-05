# Practice image foundation. CI checks `pnpm build` and does not build or push this image.
# No secrets belong in the image. Operator values stay in the environment.

FROM node:22-bookworm

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 python3-venv \
  && rm -rf /var/lib/apt/lists/*

ENV PNPM_HOME="/pnpm"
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
  && pnpm gateway:prepare

EXPOSE 8787

CMD ["pnpm", "--filter", "@ama/api", "start"]
