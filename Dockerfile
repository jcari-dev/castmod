# Small runtime image: build with dev deps, ship only dist + package.json (no runtime deps).
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci
COPY src ./src
COPY tools ./tools
COPY bench ./bench
COPY test ./test
RUN npx --no-install tsc -p tsconfig.json && node --test "dist/test/*.test.js"

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json ./
COPY --from=build /app/dist/src ./dist/src
USER node
EXPOSE 8787
# Liveness only (/healthz never sheds); orchestrators should route on /readyz (docs/OPERATIONS.md).
HEALTHCHECK --interval=10s --timeout=2s --retries=3 CMD wget -qO- http://127.0.0.1:8787/healthz || exit 1
# node is PID 1 and handles SIGTERM itself: readiness fails, in-flight work drains, then exit.
# --drain-ms stays under `docker stop`'s default 10 s grace so the drain is never cut short.
STOPSIGNAL SIGTERM
# Inside a container the server must bind all interfaces (the CLI default is 127.0.0.1, which a
# published port cannot reach). Keep the port unpublished or firewalled, and set --token.
# Mount a config with: -v $PWD/config.json:/app/config.json  and add: --config /app/config.json --watch
ENTRYPOINT ["node", "dist/src/cli.js", "serve", "--host", "0.0.0.0", "--port", "8787", "--drain-ms", "8000"]
