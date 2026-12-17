FROM node:24-bookworm-slim

WORKDIR /app
ENV NODE_ENV=production \
    CATRACA_DB=/data/catraca.sqlite \
    HOST=0.0.0.0 \
    PORT=3000

RUN install -d -o node -g node /data
COPY package.json ./
COPY src ./src

USER node
EXPOSE 3000
CMD ["node", "src/server.mjs"]
