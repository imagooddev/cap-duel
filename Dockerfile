# Node 24 runs the TypeScript as it is, and there are no packages to install.
FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json ./
COPY src ./src
CMD ["node", "src/bot.ts"]
