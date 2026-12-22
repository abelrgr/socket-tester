FROM node:26-alpine AS build
WORKDIR /app
RUN npm install --global pnpm@12.30.1
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY patches patches
COPY apps/cli/package.json apps/cli/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/engine/package.json packages/engine/
COPY packages/mock/package.json packages/mock/
COPY packages/runner/package.json packages/runner/
COPY packages/schema/package.json packages/schema/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm run build

FROM node:26-alpine
LABEL org.opencontainers.image.title="Socket Tester" \
      org.opencontainers.image.source="https://github.com/abelrgr/socket-tester" \
      org.opencontainers.image.licenses="MIT"
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DATA_DIR=/data
COPY --from=build /app/apps/server/dist/main.mjs /app/main.mjs
COPY --from=build /app/apps/web/dist /app/web
COPY LICENSE /app/
RUN printf '#!/bin/sh\nexec node /app/main.mjs "$@"\n' > /usr/local/bin/socket-tester \
 && chmod +x /usr/local/bin/socket-tester \
 && mkdir /data && chown node:node /data && chmod 700 /data
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --start-interval=1s \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/api/health`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "/app/main.mjs"]
