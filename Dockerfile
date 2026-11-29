ARG NODE_IMAGE=node:24.20.0-bookworm-slim
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=7860
COPY --from=build /app/dist ./dist
COPY --from=build /app/node_modules/pngjs ./node_modules/pngjs
COPY LICENSE ./
USER node
EXPOSE 7860
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node","dist/server.mjs"]

FROM ${NODE_IMAGE} AS probe
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-noto-cjk ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=build /app/node_modules/playwright-core ./node_modules/playwright-core
COPY scripts/browser.mjs ./scripts/browser.mjs
COPY deploy/probe-pool.mjs ./deploy/probe-pool.mjs
ENV CHROMIUM_PATH=/usr/bin/chromium PORT=4581 PROBE_PORT=4581
USER node
EXPOSE 4581
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:4581/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node","deploy/probe-pool.mjs"]

FROM runtime AS studio
