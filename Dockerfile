# Build stage: needs npm, which the runtime image does not have.
FROM cgr.dev/chainguard/node:latest@sha256:cea8f53ea13b69521f845cf988e06b21c7b29ec7873e4d130706b6541c18b094 AS build

ENV NODE_ENV production
WORKDIR /usr/src/app
COPY . .
RUN npm ci --omit=dev --ignore-scripts

# Runtime stage: distroless Node 26, no npm and no shell.
FROM public.ecr.aws/t3d5i9m2/konnect-public-base-node-distroless:26@sha256:9b86e9edac6ae1421aee4e9208f12352bc8e655453ff63331d4fdc9bca92418c
ENV NODE_ENV=production
ENV MOCKBIN_REDIS=redis://redis:6379

WORKDIR /usr/src/app
COPY --from=build --chown=nonroot:nonroot /usr/src/app .
USER nonroot

EXPOSE 8080
CMD ["server.js"]
