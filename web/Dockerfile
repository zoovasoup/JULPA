FROM oven/bun:1.4-slim

WORKDIR /app
COPY package.json tsconfig.json ./
COPY src ./src
COPY public ./public

ENV PORT=3000
ENV NODE_ENV=production
EXPOSE 3000

CMD ["bun", "src/server.ts"]
