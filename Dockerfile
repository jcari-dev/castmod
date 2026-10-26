# Small runtime image: build with dev deps, ship only dist + package.json (no runtime deps).
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci
COPY src ./src
COPY tools ./tools
COPY bench ./bench
COPY test ./test
RUN npx tsc -p tsconfig.json && node --test "dist/test/*.test.js"

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json ./
COPY --from=build /app/dist/src ./dist/src
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8787/healthz || exit 1
# Mount a config with: -v $PWD/config.json:/app/config.json  and add: --config /app/config.json --watch
ENTRYPOINT ["node", "dist/src/cli.js", "serve", "--port", "8787"]
