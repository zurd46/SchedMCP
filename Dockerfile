FROM node:22-slim

RUN apt-get update && apt-get install -y git && rm -rf /var/lib/apt/lists/*

# Install Claude Code CLI globally
RUN npm install -g @anthropic-ai/claude-code

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src/ ./src/

RUN npx tsc
RUN npm prune --omit=dev

RUN mkdir -p /app/data /app/data/repos

ENV NODE_ENV=production
ENV TRANSPORT=http
ENV HOST=0.0.0.0
ENV DATABASE_PATH=/app/data/sched_mcp.db
ENV GIT_REPOS_DIR=/app/data/repos

EXPOSE 3100

CMD ["node", "dist/index.js"]
