FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY --from=build /app/dist ./dist
COPY migrations ./migrations
COPY start.sh ./start.sh
RUN sed -i 's/\r$//' start.sh \
  && chmod +x start.sh \
  && mkdir -p /data/images /tmp/tessdata-cache \
  && chown -R node:node /app /data/images /tmp/tessdata-cache
USER node
EXPOSE 3000
CMD ["./start.sh"]
