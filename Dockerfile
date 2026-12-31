# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS base
RUN apt-get update \
    && apt-get install -y --no-install-recommends git \
    && npm install --global pnpm@12.25.1 --no-audit --no-fund \
    && rm -rf /var/lib/apt/lists/* /root/.npm

FROM rust:1.90-bookworm AS native
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY native/ ./native/
RUN cargo build --locked --release

FROM base AS build
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY tsconfig.json README.md LICENSE THIRD_PARTY_NOTICES.txt ./
COPY src/ ./src/
COPY test/ ./test/
COPY --from=native /app/target/release/strict-lint-core /tmp/strict-lint-core
RUN pnpm run build:js \
    && mv /tmp/strict-lint-core "dist/strict-lint-core-linux-$(node -p 'process.arch')" \
    && node --test test/*.test.mjs

FROM build AS pack
RUN mkdir /out && pnpm pack --ignore-scripts --pack-destination /out

FROM scratch AS package
COPY --from=pack /out/ /

FROM base AS cli
COPY --from=build /app/dist/ /opt/strict-lint/dist/
COPY --from=build /app/package.json /app/LICENSE /app/THIRD_PARTY_NOTICES.txt /opt/strict-lint/
WORKDIR /workspace
USER node
ENTRYPOINT ["node", "/opt/strict-lint/dist/cli.js"]
CMD ["--help"]
