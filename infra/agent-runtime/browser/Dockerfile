# syntax=docker/dockerfile:1.10
# The sealed box with a browser (CNX-10, #2018): Chromium, the program that goes through the steps of one call, the one that keeps a browser open for
# an agent (SBX-4, #2075), and the one that opens the pages of a website for a knowledge base (KNW-3, #2157). No agent writes a program for it: a call names pages and steps. What runs in it all the same is what a page brings along, so it stands behind the same walls as the box for
# code, and is made and thrown away in the same way. docs/agents/web.md is the guide.
#
#   docker build -f infra/agent-runtime/browser/Dockerfile -t nexgile/agent-browser:dev .
#
# Chromium comes from Debian with its security updates, so a new build of the image has the newest one.
#
# Behind a TLS-inspecting proxy: docker build --secret id=extra_ca,src=/path/to/ca.pem …

FROM node:22-trixie-slim@sha256:45721e27b64d8e502e2f73c1662ecc4ec1e21da6c750402cbff7b508b4e42298 AS driver
# What the repository has too, and the digest of its package at https://www.npmjs.com/package/playwright-core
ARG PLAYWRIGHT_VERSION=1.63.0
ARG PLAYWRIGHT_SHA512=rYCsBF/M5HjUch52bbtVONEFjv6Xu8sm8h72dNlR5bzIE1fvC/bxgspzkjSfU+MweEMmPM8KJebG6nnyxo5mCg==
WORKDIR /build
RUN --mount=type=secret,id=extra_ca,required=false \
    set -eu; \
    if [ -s /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi; \
    npm pack --silent "playwright-core@${PLAYWRIGHT_VERSION}"; \
    test "$(node -p 'require("node:crypto").createHash("sha512").update(require("node:fs").readFileSync(process.argv[1])).digest("base64")' "playwright-core-${PLAYWRIGHT_VERSION}.tgz")" = "$PLAYWRIGHT_SHA512"; \
    mkdir -p /box/node_modules/playwright-core; \
    tar -xzf "playwright-core-${PLAYWRIGHT_VERSION}.tgz" --strip-components=1 -C /box/node_modules/playwright-core; \
    # what only installs browsers, records and shows
    rm -rf /box/node_modules/playwright-core/bin /box/node_modules/playwright-core/lib/vite
COPY infra/agent-runtime/browser/drive.ts infra/agent-runtime/browser/computer.ts infra/agent-runtime/browser/read.ts infra/agent-runtime/browser/in-page.ts infra/agent-runtime/browser/page.ts infra/agent-runtime/browser/words.ts /box/
COPY infra/agent-runtime/box/inside.py /box/
COPY LICENSE NOTICE TRADEMARK.md /licenses/
COPY infra/agent-runtime/browser/notices.mjs ./
RUN node notices.mjs /usr/local/LICENSE /box/node_modules /licenses/THIRD_PARTY_LICENSES.txt

FROM node:22-trixie-slim@sha256:45721e27b64d8e502e2f73c1662ecc4ec1e21da6c750402cbff7b508b4e42298
# libnss3-tools: a company whose proxy looks into every line has a certificate authority of its own, and Chromium learns of it there.
# The fonts: letters of Latin, Greek and Cyrillic, of Chinese, Japanese and Korean, and signs, so that a picture shows what stands on a page
RUN set -eu; \
    apt-get update; \
    DEBIAN_FRONTEND=noninteractive apt-get upgrade -y --no-install-recommends; \
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends chromium-headless-shell python3 libnss3-tools fontconfig fonts-liberation fonts-noto-core fonts-noto-cjk fonts-noto-color-emoji; \
    # Node.js alone is needed, and nothing that would load a package
    rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-* /usr/local/include; \
    rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/*.deb /var/log/apt /var/log/dpkg.log; \
    # no program that takes the rights of another user
    find / -xdev -perm /6000 -type f -exec chmod a-s {} +; \
    ln -s /usr/bin/python3 /usr/local/bin/python3; \
    # the list of fonts, which nobody can write later
    fc-cache -s; \
    chromium-headless-shell --version
COPY --from=driver /box/ /box/
COPY --from=driver /licenses/ /usr/share/doc/nexgile/
RUN --mount=type=bind,source=infra/notices/debian-packages.sh,target=/tmp/debian-packages.sh \
    sh /tmp/debian-packages.sh /usr/share/doc/nexgile/THIRD_PARTY_LICENSES.txt

ENV PYTHONDONTWRITEBYTECODE=1 LANG=C.UTF-8
# By number, as Kubernetes checks it. Nobody else on the machine has this user
USER 65531:65531
WORKDIR /work
# The box is asked over its standard input, and has no port. This says only that Python starts
HEALTHCHECK --interval=60s --timeout=10s --retries=3 CMD ["/usr/local/bin/python3", "-I", "-S", "-c", ""]
ENTRYPOINT ["/usr/local/bin/python3", "-I", "-S", "-B", "/box/inside.py"]

ARG GIT_SHA=dev
ARG VERSION=0.0.0-dev
LABEL org.opencontainers.image.source="https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode" \
      org.opencontainers.image.revision="${GIT_SHA}" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.licenses="Apache-2.0" \
      org.opencontainers.image.vendor="Nexgile Technologies Pvt Ltd" \
      org.opencontainers.image.title="Nexgile sealed box with a browser" \
      org.opencontainers.image.url="https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode" \
      org.opencontainers.image.description="Nexgile sealed box with a browser, a closed container that opens pages of allowed sites for an agent, without rights and without a network of its own"
