FROM node:22-bookworm
RUN npm install --global @earendil-works/pi-coding-agent@1.10.0 && pi --version
COPY mcp.json settings.json supervisor.mjs ping.mjs /opt/friday/
COPY prompts /opt/friday/prompts
COPY skills /opt/friday/skills
COPY bin /opt/friday/bin
RUN chmod 755 /opt/friday/bin/*.mjs \
  && ln -s /opt/friday/bin/web.mjs /usr/local/bin/web \
  && ln -s /opt/friday/bin/schematics.mjs /usr/local/bin/schematics
ENV HOME=/state/home \
    PI_CODING_AGENT_DIR=/state/pi \
    PI_CODING_AGENT_SESSION_DIR=/state/pi/sessions
WORKDIR /state/work
CMD ["node", "/opt/friday/supervisor.mjs"]
