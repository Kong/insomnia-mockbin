FROM cgr.dev/chainguard/node:latest@sha256:9dc5ff4dd05c4b3ad436b0a921b13d957207bfd2aa23df1d6d601061e2ff738c

ENV NODE_ENV production
WORKDIR /usr/src/app
COPY --chown=node:node . .
RUN npm ci --omit=dev --ignore-scripts
USER node
ENV MOCKBIN_REDIS "redis://redis:6379"
EXPOSE 8080
CMD ["server.js"]