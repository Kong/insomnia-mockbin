# Build stage: needs npm, which the runtime image does not have.
FROM cgr.dev/chainguard/node:latest@sha256:cea8f53ea13b69521f845cf988e06b21c7b29ec7873e4d130706b6541c18b094 AS build

ENV NODE_ENV production
WORKDIR /usr/src/app
COPY . .
RUN npm ci --omit=dev --ignore-scripts

# Runtime stage: distroless Node 26, no npm and no shell.
FROM public.ecr.aws/t3d5i9m2/konnect-public-base-node-distroless:26@sha256:03d7fc307a39e6f6ce52591db89c7f1f0378ba0b4bd48bb8af5bbf1a4c132768
ENV NODE_ENV=production
ENV MOCKBIN_REDIS=redis://redis:6379

WORKDIR /usr/src/app
COPY --from=build --chown=nonroot:nonroot /usr/src/app .
USER nonroot

EXPOSE 8080
CMD ["server.js"]
