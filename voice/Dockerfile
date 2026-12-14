FROM node:22-bookworm
RUN npm install -g bun@1.4.4
WORKDIR /app
COPY daemon.mjs page.html voice/
ENV VOICE_BIND=0.0.0.0 \
    VOICE_BOT_URL=http://{name}-host:25575
EXPOSE 25599
CMD ["bun", "voice/daemon.mjs"]
