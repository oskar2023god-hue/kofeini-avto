# Образ для Railway / Render / Fly.io и любого Docker-хостинга.
# Приложение не имеет зависимостей, поэтому сборка минимальная.
FROM node:22-alpine

ENV NODE_ENV=production
# Платформа сама подставит PORT; по умолчанию 3000
ENV PORT=3000
# Данные выносим в /data — этот путь монтируется томом
ENV DATA_DIR=/data

WORKDIR /app

# сначала только манифест — слой кэшируется
COPY package.json ./
# затем код
COPY server.js ./
COPY lib ./lib
COPY public ./public

RUN mkdir -p /data && addgroup -S app && adduser -S app -G app && chown -R app:app /data /app
USER app

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
