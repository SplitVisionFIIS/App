FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY migrations ./migrations
COPY start.sh ./start.sh
RUN sed -i 's/\r$//' start.sh && chmod +x start.sh && mkdir -p /data/images /tmp/tessdata-cache
EXPOSE 3000
CMD ["./start.sh"]
