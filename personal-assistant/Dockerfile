FROM node:22.23.0-alpine@sha256:ab07539e0988b63558ff621f5fbe1077054c39d9809112974fb79993949d41cd AS build
WORKDIR /src
COPY package.json ./
COPY scripts ./scripts
COPY src ./src
COPY vendor ./vendor
ARG CCPLANT_PARENT_ORIGIN
RUN test -n "$CCPLANT_PARENT_ORIGIN" && CCPLANT_PARENT_ORIGIN="$CCPLANT_PARENT_ORIGIN" npm run build

FROM nginxinc/nginx-unprivileged:1.27.4-alpine@sha256:62a904036bfc0e4a4f2b556e34cbf17bc136b47fde8cdb4628762725f48c5782
COPY --chown=101:101 nginx.conf /etc/nginx/nginx.conf
COPY --from=build --chown=101:101 /src/dist /usr/share/nginx/html
USER 101:101
EXPOSE 8080
