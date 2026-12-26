# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS base
RUN apt-get update \
    && apt-get install -y --no-install-recommends git \
    && rm -rf /var/lib/apt/lists/*

FROM base AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY tsconfig.json README.md LICENSE ./
COPY src/ ./src/
COPY test/ ./test/
RUN npm test

FROM build AS pack
RUN mkdir /out && npm pack --ignore-scripts --pack-destination /out

FROM scratch AS package
COPY --from=pack /out/ /

FROM base AS cli
COPY --from=build /app/dist/ /opt/strict-lint/dist/
COPY --from=build /app/package.json /app/LICENSE /opt/strict-lint/
WORKDIR /workspace
USER node
ENTRYPOINT ["node", "/opt/strict-lint/dist/cli.js"]
CMD ["--help"]
