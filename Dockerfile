# Node 24 runs the TypeScript as it is. One package, sharp, draws the question cards.
FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY web ./web
# The question bank is not in the repo: build it first with src/bake.ts.
COPY data/bank.json ./data/bank.json
CMD ["node", "src/bot.ts"]
