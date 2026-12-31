# syntax=docker/dockerfile:1.7
# The programs of the screen's container test (MCH-7, infra/runner/screen-smoke.ts): the same small till in Java, GTK, Qt and
# Electron, and LibreOffice, each in the form in which its makers publish it. They bring no system library, so the test
# finds what the runner image lacks. Never part of the runner image.
#
#   docker build -t nexgile/screen-programs:dev infra/runner/screen-programs
FROM debian:13-slim AS programs
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl unzip gcc libc6-dev pkg-config libgtk-3-dev python3-pip
ARG ELECTRON_VERSION=45.8.3
ARG ELECTRON_SHA256=274b637d90afc70e027efac2423161769b4ccc953c3af248d0287af6e6fe5d4c
ARG JDK_VERSION=21.0.13.1+2
ARG JDK_SHA256=bb8a93f9ae6e7a693b2b721e85dbeff26ae1a77447985a8d7afcdd9c7cf6222e
ARG LIBREOFFICE_VERSION=26.8.4.1
ARG LIBREOFFICE_SHA256=85f94dd96f82406b84270e3818666ef3a906a5963105fcf4c8e7724d3e6bff75
ARG PYSIDE_VERSION=6.12.1
# Behind a TLS-inspecting proxy: --secret id=extra_ca,src=<bundle.pem>, as for the runner image
RUN --mount=type=secret,id=extra_ca,required=false set -eu; \
    if [ -s /run/secrets/extra_ca ]; then export CURL_CA_BUNDLE=/run/secrets/extra_ca PIP_CERT=/run/secrets/extra_ca; fi; \
    mkdir -p /programs/electron /programs/jdk /tmp/office; \
    fetch() { curl -fsSL --retry 3 -o "$2" "$1"; echo "$3  $2" | sha256sum -c -; }; \
    fetch "https://github.com/electron/electron/releases/download/v${ELECTRON_VERSION}/electron-v${ELECTRON_VERSION}-linux-x64.zip" /tmp/electron.zip "$ELECTRON_SHA256"; \
    unzip -q /tmp/electron.zip -d /programs/electron; \
    fetch "https://github.com/adoptium/temurin21-binaries/releases/download/jdk-$(echo "$JDK_VERSION" | sed 's/+/%2B/')/OpenJDK21U-jdk_x64_linux_hotspot_$(echo "$JDK_VERSION" | tr + _).tar.gz" /tmp/jdk.tgz "$JDK_SHA256"; \
    tar -xzf /tmp/jdk.tgz -C /programs/jdk --strip-components=1; \
    fetch "https://downloadarchive.documentfoundation.org/libreoffice/old/${LIBREOFFICE_VERSION}/deb/x86_64/LibreOffice_${LIBREOFFICE_VERSION}_Linux_x86-64_deb.tar.gz" /tmp/office.tgz "$LIBREOFFICE_SHA256"; \
    tar -xzf /tmp/office.tgz -C /tmp/office --strip-components=1; \
    for package in /tmp/office/DEBS/*.deb; do dpkg -x "$package" /programs/office; done; \
    pip install --no-cache-dir --break-system-packages --target /programs/qt --only-binary :all: --python-version 3.13 "pyside6-essentials==${PYSIDE_VERSION}"
COPY . /programs/src
RUN gcc /programs/src/till.c -o /programs/till-gtk $(pkg-config --cflags --libs gtk+-3.0); \
    /programs/jdk/bin/javac -d /programs/src /programs/src/Till.java; \
    chmod -R go-w,a+rX /programs

FROM scratch
COPY --from=programs /programs /opt/screen-programs
# Nothing starts from this image; the user is the runner image's, so that it never names root
USER 10001:10001
CMD ["none"]
