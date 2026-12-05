FROM node:22-alpine AS build
WORKDIR /app/api
COPY api/package*.json ./
RUN npm ci
COPY api/ ./
RUN npm run build

FROM node:22-alpine AS production-deps
WORKDIR /app/api
COPY api/package*.json ./
RUN npm ci --omit=dev

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=production-deps --chown=node:node /app/api/node_modules ./api/node_modules
COPY --from=build --chown=node:node /app/api/dist ./api/dist
COPY --from=build --chown=node:node /app/api/package.json ./api/package.json
COPY --from=build --chown=node:node /app/api/scripts/migrate.js ./api/scripts/migrate.js
COPY --chown=node:node database ./database
WORKDIR /app/api
USER node
EXPOSE 4000
CMD ["sh", "-c", "npm run db:migrate && npm start"]
