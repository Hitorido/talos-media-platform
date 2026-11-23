FROM gradle:9.8.1-jdk21 AS build
WORKDIR /workspace
COPY settings.gradle.kts build.gradle.kts ./
COPY src ./src
RUN gradle --no-daemon installDist

FROM mcr.microsoft.com/playwright/java:v1.58.0-noble
USER root
RUN apt-get update \
	&& apt-get install -y --no-install-recommends ca-certificates curl \
	&& rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build --chown=pwuser:pwuser /workspace/build/install/talos-kotatsu-parser-service /app
ENV HOME=/home/pwuser
ENV PORT=10000
ENV JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=65.0 -XX:+ExitOnOutOfMemoryError"
EXPOSE 10000
USER pwuser
HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=3 \
	CMD curl --fail --silent "http://127.0.0.1:${PORT:-10000}/health" || exit 1
CMD ["/app/bin/talos-kotatsu-parser-service"]