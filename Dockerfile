FROM node:22-bookworm-slim AS bgutil-builder

ARG BGUTIL_VERSION=2.0.2

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir -p /opt/bgutil \
  && curl -fsSL "https://github.com/Brainicism/bgutil-ytdlp-pot-provider/archive/refs/tags/${BGUTIL_VERSION}.tar.gz" \
    | tar -xz -C /opt/bgutil --strip-components=1

WORKDIR /opt/bgutil/server

RUN npm ci --no-audit --no-fund \
  && npx tsc \
  && npm prune --omit=dev \
  && node -e "import('canvas').then(() => console.log('canvas ok'))" \
  && node build/main.js --help

FROM node:22-bookworm-slim

ARG BGUTIL_VERSION=2.0.2

RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg python3 python3-pip ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && pip3 install --break-system-packages --no-cache-dir yt-dlp yt-dlp-ejs "bgutil-ytdlp-pot-provider==${BGUTIL_VERSION}"

COPY --from=bgutil-builder /opt/bgutil/server/build /opt/bgutil-server/build
COPY --from=bgutil-builder /opt/bgutil/server/node_modules /opt/bgutil-server/node_modules
COPY --from=bgutil-builder /opt/bgutil/server/package.json /opt/bgutil-server/package.json

RUN yt-dlp --version \
  && python3 -c "import yt_dlp_plugins.extractor.getpot_bgutil_http as m; print('bgutil plugin:', m.BgUtilHTTPPTP.PROVIDER_NAME)" \
  && node /opt/bgutil-server/build/main.js --help

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

ARG VITE_SPOTIFY_CLIENT_ID=547bfdfc34c14a4dbc45a52b490743d7
ENV VITE_SPOTIFY_CLIENT_ID=$VITE_SPOTIFY_CLIENT_ID
RUN npm run build

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3001
ENV BGUTIL_SERVER_PATH=/opt/bgutil-server/build/main.js

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3001) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["npm", "start"]
