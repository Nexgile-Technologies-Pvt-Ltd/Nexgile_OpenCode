# syntax=docker/dockerfile:1.10
# The box of a workbench (TOL-4, #2153): the computer on which an agent works with a shell, files and packages. It is a box like the one for code,
# behind the same walls and with the same first program (infra/agent-runtime/box/inside.py), and only the walls of gVisor are enough for it.
# docs/agents/workbench.md is the guide.
#
#   docker build -f infra/agent-runtime/workbench/Dockerfile --build-arg TOOLS=node -t nexgile/agent-workbench-node:dev .
#
# TOOLS says what is in it beside the shell: `general` (nothing more), `python`, `node` or `java`. What else a package needs comes from the mirror
# that the area allows, never from here.
#
# The programs come from Debian with its security updates, so a new build of the image has the newest ones.
FROM node:22-trixie-slim@sha256:45721e27b64d8e502e2f73c1662ecc4ec1e21da6c750402cbff7b508b4e42298 AS from-node
# npm by itself: the one that comes with Node.js 22 (npm 10) brings cross-spawn 7.0.6 with CVE-2026-137199, which Cloud CI's scan of the images refuses.
# This one runs with the same Node.js and has no cross-spawn. The box reaches only a mirror of the area, so npm cannot come at its first use as in infra/Dockerfile.runner
ARG NPM_VERSION=11.21.3
ARG NPM_SHA256=ee5fc68e724c4bdba38db9d96d9c661d4e736e4be7001ae44d2fbbaa52159514
RUN --mount=type=secret,id=extra_ca,required=false \
    set -eu; \
    if [ -s /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi; \
    cd /tmp; \
    npm pack --silent "npm@${NPM_VERSION}"; \
    echo "${NPM_SHA256}  npm-${NPM_VERSION}.tgz" | sha256sum -c -; \
    rm -rf /usr/local/lib/node_modules/npm; \
    mkdir /usr/local/lib/node_modules/npm; \
    tar -xzf "npm-${NPM_VERSION}.tgz" --strip-components=1 --no-same-owner -C /usr/local/lib/node_modules/npm; \
    rm "npm-${NPM_VERSION}.tgz"; \
    test "$(npm --version)" = "${NPM_VERSION}"
# our own texts, which the last stage takes over as every image does (infra/image-notices.ts)
COPY LICENSE NOTICE TRADEMARK.md /licenses/

FROM python:3.12-slim-trixie@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76 AS from-python

# The same Debian as the two above, with nothing of its own
FROM debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979
RUN set -eu; \
    apt-get update; \
    DEBIAN_FRONTEND=noninteractive apt-get upgrade -y --no-install-recommends; \
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      python3 ca-certificates bash curl git git-lfs jq file less patch make tree ripgrep procps \
      tar gzip bzip2 xz-utils zip unzip zstd sqlite3 libxml2-utils; \
    rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/*.deb /var/log/apt /var/log/dpkg.log; \
    ln -s /usr/bin/python3 /usr/local/bin/python3; \
    # large files come only when somebody asks for one, so a copy of a repository stays small
    git lfs install --system --skip-smudge --skip-repo

ARG TOOLS=general
RUN --mount=type=bind,from=from-node,source=/usr/local,target=/from/node --mount=type=bind,from=from-python,source=/usr/local,target=/from/python \
    set -eu; \
    case "$TOOLS" in \
      general) ;; \
      python) \
        rm /usr/local/bin/python3; \
        cp -a /from/python/. /usr/local/; \
        ldconfig; \
        python3 --version; pip --version ;; \
      node) \
        cp -a /from/node/bin/node /usr/local/bin/node; \
        mkdir -p /usr/local/lib/node_modules /usr/share/doc/nexgile/nodejs; \
        cp -a /from/node/lib/node_modules/npm /usr/local/lib/node_modules/npm; \
        cp /from/node/LICENSE /usr/share/doc/nexgile/nodejs/LICENSE; \
        ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm; \
        ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx; \
        node --version; npm --version ;; \
      java) \
        apt-get update; \
        DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends openjdk-21-jdk-headless maven; \
        rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/*.deb /var/log/apt /var/log/dpkg.log; \
        # the door of the box, for every program of Java. As an option of Java it would be printed at the head of each output
        printf '%s\n' http.proxyHost=127.0.0.1 http.proxyPort=8118 https.proxyHost=127.0.0.1 https.proxyPort=8118 >> /etc/java-21-openjdk/net.properties; \
        java --version; mvn --version ;; \
      *) echo "TOOLS is general, python, node or java, and not \"$TOOLS\"." >&2; exit 1 ;; \
    esac

COPY infra/agent-runtime/box/inside.py infra/agent-runtime/workbench/bench.py infra/agent-runtime/workbench/maven.xml /box/
COPY --from=from-node /licenses/ /usr/share/doc/nexgile/
RUN --mount=type=bind,source=infra/notices/debian-packages.sh,target=/tmp/debian-packages.sh \
    set -eu; \
    # a name for the number below: without one some programs do not start, such as a PostgreSQL that the tests of a repository bring with them
    echo 'agent:x:65531:' >> /etc/group; \
    echo 'agent:x:65531:65531:Agent:/work/.home:/bin/bash' >> /etc/passwd; \
    # no program that takes the rights of another user
    find / -xdev -perm /6000 -type f -exec chmod a-s {} +; \
    { \
      printf 'The box of a workbench holds the programs of Debian that are listed below'; \
      if [ -e /usr/local/bin/node ] || [ -e /usr/local/bin/pip ]; then printf ', and beside them:\n\n'; else printf '.\n'; fi; \
      if [ -e /usr/local/bin/node ]; then \
        printf 'Node.js %s, with the notices of everything in it: /usr/share/doc/nexgile/nodejs/LICENSE\n' "$(node --version)"; \
        printf 'npm %s and its packages, each with its licence in its folder: /usr/local/lib/node_modules/npm\n' "$(npm --version)"; \
      fi; \
      if [ -e /usr/local/bin/pip ]; then \
        printf 'Python %s: /usr/local/lib/python3.12/LICENSE.txt\n' "$(python3 -c 'import platform; print(platform.python_version())')"; \
        printf 'pip %s and its packages: /usr/local/lib/python3.12/site-packages/pip\n' "$(pip --version | cut -d' ' -f2)"; \
      fi; \
    } > /usr/share/doc/nexgile/THIRD_PARTY_LICENSES.txt; \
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
      org.opencontainers.image.title="Nexgile workbench" \
      org.opencontainers.image.url="https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode" \
      org.opencontainers.image.description="Nexgile workbench, a closed container with a shell in which an agent works for the time of a step, without rights and with no network but the addresses that its area allows"
