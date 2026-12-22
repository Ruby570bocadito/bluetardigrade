# bluetardigrade detection engine — production container
#
# Both base images are pinned by digest (the multi-arch index): a tag can
# be moved to different content, a digest cannot. The tag stays next to it
# for readers and for update tooling. To refresh after a base image
# release: `docker buildx imagetools inspect golang:1.27-alpine` (and
# alpine:3.24) and copy the "Digest:" line.
FROM golang:1.27-alpine@sha256:eb61c3873c97416fff0116553fff65d67a3549f72e11d9758849a689cdd8b523 AS builder
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-s -w" -o /out/engine ./cmd/engine

FROM alpine:3.25@sha256:69447917796609cfd4bc55d0e4989e311549510ca3c5ee4eb768e25dce5f78bc
RUN adduser -D -H -g "bluetardigrade engine" sensor
COPY --from=builder /out/engine /usr/local/bin/engine
COPY rules/ /opt/bluetardigrade/rules/
COPY sequences/ /opt/bluetardigrade/sequences/
COPY beacons.yaml thresholds.yaml /opt/bluetardigrade/
# Writable state home: the engine's relative default paths (./respond-audit.jsonl,
# ./alert-lifecycle.json, ./respond-operators.yaml, ./suppressions.yaml) resolve
# against the CWD — with the default / they would land in a root the non-root
# USER cannot write and the triage/audit surfaces would degrade silently.
RUN mkdir -p /var/lib/bluetardigrade && chown sensor:sensor /var/lib/bluetardigrade
WORKDIR /var/lib/bluetardigrade
USER sensor
EXPOSE 7777 7778
# Liveness against the engine's own probe route (the same one CI smoke uses).
# wget comes from busybox, already present in alpine.
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:7778/api/health || exit 1
ENTRYPOINT ["/usr/local/bin/engine"]
# Tokens are delivered through the environment (SF_API_TOKEN /
# SF_INGEST_TOKEN — the engine reads both as flag fallbacks), NOT baked
# into the command line: process arguments are world-readable metadata
# (docker inspect, /proc) and a token there is a leak by construction.
# Both listeners bind every interface inside the container, so the
# engine refuses to start without SF_INGEST_TOKEN and SF_API_TOKEN:
#   docker run -e SF_API_TOKEN -e SF_INGEST_TOKEN -p 127.0.0.1:7777:7777 ...
CMD ["-addr", ":7777", "-rules", "/opt/bluetardigrade/rules", "-sequences", "/opt/bluetardigrade/sequences", "-beacons", "/opt/bluetardigrade/beacons.yaml", "-thresholds", "/opt/bluetardigrade/thresholds.yaml", "-api", "0.0.0.0:7778", "-respond-audit", "/var/lib/bluetardigrade/respond-audit.jsonl", "-lifecycle", "/var/lib/bluetardigrade/alert-lifecycle.json"]
