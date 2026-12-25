# ---- build everything once ----
FROM node:22-slim AS build
WORKDIR /app
COPY . .
RUN npm ci && npm run build

# ---- API: long-running Node process + in-process workers ----
FROM node:22-slim AS api
WORKDIR /app
ENV NODE_ENV=production
# db:migrate shells out to the psql CLI, which node:22-slim doesn't include
RUN apt-get update \
    && apt-get install -y --no-install-recommends postgresql-client \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/apps/api ./apps/api
COPY --from=build /app/packages/shared ./packages/shared
EXPOSE 3000
CMD ["node", "apps/api/dist/server.js"]

# ---- web: nginx serves the static SPA and proxies /api ----
FROM nginx:1.27-alpine AS web
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf