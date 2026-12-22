FROM node:24-bookworm AS ui
WORKDIR /ui
COPY frontend/package*.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/index.html frontend/vite.config.ts frontend/tsconfig.json ./
COPY frontend/src/ src/
COPY backend/src/utils/kuai.ts backend/src/utils/pinnedMetrics.ts backend/src/utils/hostIds.ts /backend/src/utils/
ARG VITE_TIME_ZONE=Asia/Taipei
RUN npm run build

FROM node:24-bookworm AS api
WORKDIR /app
COPY backend/package*.json backend/prisma.config.ts backend/tsconfig.json ./
COPY backend/prisma/schema.prisma prisma/
COPY backend/scripts/*.ts scripts/
COPY backend/src/ src/
RUN npm ci --no-audit --no-fund && npm run build \
 && mkdir /data /keys && chown node:node /data /keys \
 && ln -s /keys/server.env /app/.env
USER node
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DATABASE_URL=file:/data/twin.db
CMD ["sh", "-c", "umask 077 && node --import tsx scripts/setup.ts && exec node dist/index.js"]

FROM nginx:stable-alpine AS web
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=ui /ui/dist/ /usr/share/nginx/html/
