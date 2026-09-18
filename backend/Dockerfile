FROM golang:1.26-alpine AS build
WORKDIR /src
COPY go.mod ./
COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -o /out/lead-api ./cmd/api

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/lead-api /lead-api
EXPOSE 8080
ENTRYPOINT ["/lead-api"]
