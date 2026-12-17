# Zero-dependency Node app — the image needs no build step and no npm install.
FROM node:24-alpine

ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    DATA_FILE=/app/data/data.json

WORKDIR /app

# Copy only runtime files (see .dockerignore)
COPY package.json server.js ./
COPY src ./src
COPY public ./public

# Persist the JSON store outside the image layers; run unprivileged.
RUN mkdir -p /app/data && chown -R node:node /app
USER node
VOLUME ["/app/data"]

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

CMD ["node", "server.js"]
