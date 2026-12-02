# The hub: the Fermented Yogurt core without a window, and a WebDAV endpoint over the same folder.
#
# Build it from the root of the repository:
#
#   docker build -f docker/hub/Dockerfile -t fermented-yogurt-hub .
#   docker run -p 8080:8080 -p 8081:8081 -v fermented-yogurt-data:/data fermented-yogurt-hub
#
# Port 8080 serves the hub API (the meetings, the search, the questions). Port 8081 serves the folder over
# WebDAV, so the app can add it as an endpoint like any other site.

FROM node:22-alpine AS build
WORKDIR /src
COPY packages/core ./packages/core
# The bundle is built here, unless the machine built it already (pnpm -C packages/core build): that keeps the
# image build working without a network.
RUN mkdir -p /out \
 && if [ -f packages/core/dist/hub.js ]; then cp packages/core/dist/hub.js /out/hub.js; \
    else npx --yes esbuild@0.28.2 packages/core/src/hub/main.ts \
           --bundle --platform=node --target=node22 --format=esm --outfile=/out/hub.js; fi

FROM node:22-alpine
WORKDIR /app
COPY --from=build /out/hub.js ./hub.js

ENV FERMENTED_YOGURT_DATA=/data
ENV FERMENTED_YOGURT_HUB_PORT=8080
ENV FERMENTED_YOGURT_WEBDAV_PORT=8081
VOLUME ["/data"]
EXPOSE 8080 8081

CMD ["node", "hub.js"]
