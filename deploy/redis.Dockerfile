FROM debian:bookworm-slim AS builder
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl build-essential && rm -rf /var/lib/apt/lists/*
# Last selected BSD-3-Clause Redis 7.2 source, reviewed separately from Redis 8.
ARG REDIS_REVISION=89b55829d24d05de8c791b9567a24067f67424e4
RUN curl -fL https://codeload.github.com/redis/redis/tar.gz/${REDIS_REVISION} -o /tmp/redis.tar.gz \
    && echo 'd1bc90960bf25dae0d63da6d0ae354f282189bd0f293e7bd848e270e6c71b310  /tmp/redis.tar.gz' | sha256sum -c - \
    && mkdir /src && tar -xzf /tmp/redis.tar.gz -C /src --strip-components=1 \
    && make -C /src -j2 MALLOC=libc BUILD_TLS=no REDIS_CFLAGS='' REDIS_LDFLAGS=''
FROM debian:bookworm-slim
RUN groupadd --gid 10001 redis && useradd --uid 10001 --gid redis redis && mkdir /data && chown redis:redis /data
COPY --from=builder /src/src/redis-server /src/src/redis-cli /usr/local/bin/
COPY --from=builder /src/COPYING /usr/share/doc/redis/COPYING
USER redis
WORKDIR /data
EXPOSE 6379
CMD ["redis-server", "--appendonly", "yes", "--maxmemory", "256mb", "--maxmemory-policy", "noeviction"]
