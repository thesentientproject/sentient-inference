FROM node:22-alpine

LABEL org.opencontainers.image.title="Sentient Gateway" \
      org.opencontainers.image.description="Zero-pause free-tier AI inference API & coding-agent router (OpenAI, Anthropic, MCP)" \
      org.opencontainers.image.source="https://github.com/thesentientproject/sentient-inference/tree/main/gateway" \
      org.opencontainers.image.licenses="MIT"

WORKDIR /app

COPY package.json .env.example ./
COPY src ./src
COPY scripts ./scripts
COPY command-center ./command-center
COPY render ./render

RUN mkdir -p /data && chown -R node:node /app /data

USER node

ENV NODE_ENV=production \
    DOCKER=true \
    HOST=0.0.0.0 \
    PORT=8787 \
    DATA_DIR=/data

EXPOSE 8787

VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8787) + '/').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "scripts/local-server.mjs"]
