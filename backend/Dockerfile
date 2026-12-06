# syntax=docker/dockerfile:1
FROM golang:1.24-alpine AS build
WORKDIR /src
COPY go.mod ./
RUN go mod download
COPY *.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/backend . \
 && mkdir -p /out/data

# Minimal image: no shell, runs as a non-root user (uid 65532).
FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/backend /backend
COPY --from=build --chown=nonroot:nonroot /out/data /data
ENV ADDR=0.0.0.0:8080 \
    DATA_DIR=/data
EXPOSE 8080
VOLUME ["/data"]
HEALTHCHECK --interval=10s --timeout=5s --start-period=5s --retries=3 CMD ["/backend", "healthcheck"]
ENTRYPOINT ["/backend"]
