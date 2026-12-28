# syntax=docker/dockerfile:1.7
# The sealed box of the agent Runtime (SBX-1, #2072): Python 3.12 and Node.js with a few packages for numbers, tables, charts and files.
# One container of this image runs one program and is thrown away. The service that makes it is `nexgile-agent-runtime boxes`
# (packages/agent-runtime/src/box), and docs/agents/sealed-box.md is the guide.
#
#   docker build -f infra/agent-runtime/box/Dockerfile -t nexgile/agent-box:dev .
#
# No shell, no package manager and no program that takes the rights of another user: what a box does not have, nobody can use in it.
#
# Behind a TLS-inspecting proxy: docker build --secret id=extra_ca,src=/path/to/ca.pem …

FROM gcr.io/distroless/cc-debian13@sha256:d3060f1f46d2e4b2e11b5dfc1244df4402ec9f3e3cc2ecca5eae6bd1ee76890a AS base

FROM node:22-trixie-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS node

FROM python:3.12-slim-trixie@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76 AS python
WORKDIR /build
COPY infra/agent-runtime/box/packages.txt ./
RUN --mount=type=secret,id=extra_ca,required=false \
    set -eu; \
    if [ -s /run/secrets/extra_ca ]; then export PIP_CERT=/run/secrets/extra_ca; fi; \
    pip install --no-cache-dir --no-compile --disable-pip-version-check --root-user-action=ignore --require-hashes --only-binary :all: -r packages.txt; \
    # what is only there to install, to test or to draw windows
    pip uninstall -y --root-user-action=ignore pip; \
    cd /usr/local/lib/python3.12; \
    rm -rf ensurepip idlelib lib-dynload/_gdbm* lib-dynload/_dbm* lib-dynload/readline* lib-dynload/_curses* lib2to3 tkinter turtledemo test site-packages/matplotlib/tests site-packages/mpl_toolkits/tests; \
    find site-packages -type d -name tests -prune -exec rm -rf {} +; \
    rm -f /usr/local/bin/idle* /usr/local/bin/pip* /usr/local/bin/pydoc* /usr/local/bin/2to3* /usr/local/bin/python3*-config /usr/local/bin/f2py /usr/local/bin/numpy-config /usr/local/bin/fonttools /usr/local/bin/pyft* /usr/local/bin/ttx; \
    python3 -m compileall -q -j 0 /usr/local/lib/python3.12
# The list of fonts, so that the first chart does not look for them, and the libraries of the system that Python and its packages load
RUN set -eu; \
    MPLCONFIGDIR=/opt/matplotlib python3 -c 'import matplotlib.pyplot'; \
    mkdir -p /libraries; \
    find /usr/local -name '*.so*' -type f -o -name python3.12 -type f | xargs ldd 2>/dev/null \
      | sed -n 's/.*=> \(\/[^ ]*\) .*/\1/p' | grep -v '^/usr/local' | sort -u \
      | grep -Ev '/(libc|libm|libdl|libpthread|librt|libgcc_s|libstdc\+\+|ld-linux[^/]*)\.so' \
      | while read -r one; do to="/libraries/usr/${one#/usr}"; mkdir -p "$(dirname "$to")"; cp -L "$one" "$to"; done; \
    mkdir -p /debian; \
    find /libraries -name '*.so*' | while read -r one; do dpkg -S "*/$(basename "$one")" 2>/dev/null || true; done | grep -v '^diversion' | cut -d: -f1 | sort -u > /debian/names.txt; \
    while read -r name; do \
      dpkg-query -W -f '${Package} ${Version}\n' "$name" | head -n 1 >> /debian/versions.txt; \
      mkdir -p "/libraries/usr/share/doc/$name"; cp "/usr/share/doc/$name/copyright" "/libraries/usr/share/doc/$name/copyright"; \
    done < /debian/names.txt
COPY LICENSE NOTICE TRADEMARK.md /licenses/
COPY infra/agent-runtime/box/notices.py ./
COPY --from=node /usr/local/LICENSE /usr/local/include/node/node_version.h /node/
RUN --mount=type=bind,from=base,source=/var/lib/dpkg/status.d,target=/base set -eu; \
    node="$(sed -n 's/^#define NODE_\(MAJOR\|MINOR\|PATCH\)_VERSION //p' /node/node_version.h | paste -sd. -)"; \
    python3 notices.py /node/LICENSE "$node" /debian /base /licenses/THIRD_PARTY_LICENSES.txt

FROM base
COPY --from=python /usr/local/bin/python3.12 /usr/local/bin/python3
COPY --from=python /usr/local/lib/ /usr/local/lib/
COPY --from=python /libraries/ /
COPY --from=python /opt/matplotlib /opt/matplotlib
COPY --from=python /licenses/ /usr/share/doc/nexgile/
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY infra/agent-runtime/box/inside.py /box/inside.py

ENV PYTHONDONTWRITEBYTECODE=1 LANG=C.UTF-8 LD_LIBRARY_PATH=/usr/local/lib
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
      org.opencontainers.image.title="Nexgile sealed box" \
      org.opencontainers.image.url="https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode" \
      org.opencontainers.image.description="Nexgile sealed box, a closed container that runs one program of an agent or of a workflow, without a network and without rights"
