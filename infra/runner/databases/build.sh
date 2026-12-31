#!/bin/sh
# The programs of the databases beside a workspace (MCH-6): PostgreSQL in three versions, MySQL and Valkey, which speaks as Redis does,
# in one folder that can stand anywhere. A stage of infra/Dockerfile.runner runs it; infra/runner/README.md, "Databases", says how to
# update each. docs/cloud/databases-in-a-workspace.md is the guide.
#
#   build.sh <folder for the programs> <folder for their notices>
#
# - PostgreSQL and Valkey come from signed archives (PostgreSQL's own for Debian, whose key is in pgdg.asc, and Debian's), in the newest
#   version of the day, so that a build of the image has their repairs. MySQL's file is named here with its SHA-256.
# - Libraries that the image has not lie in lib/, and each program looks there first by itself: nobody has to set LD_LIBRARY_PATH.
set -eu
out=$1 notices=$2
here=$(cd "$(dirname "$0")" && pwd)
arch=$(dpkg --print-architecture)

POSTGRES="16 17 18"
# The programs of the newest version work with the servers of all of them
CLIENT=18
MYSQL_VERSION=8.4.11
MYSQL_AMD64=mysql-$MYSQL_VERSION-linux-glibc2.28-x86_64-minimal
MYSQL_AMD64_SHA256=383f54e124d5f325d67f0c6912a8f96814eedc761a17ea30112e52fa4cc6b143
MYSQL_ARM64=mysql-$MYSQL_VERSION-linux-glibc2.28-aarch64
MYSQL_ARM64_SHA256=04b2f9791d314167a9eb83abcb476f45a7cd9e4aa88fa7a638cba40d1bc2a109

if [ -s /run/secrets/extra_ca ]; then export CURL_CA_BUNDLE=/run/secrets/extra_ca; fi
work=$(mktemp -d)
cd "$work"
install -m 0644 "$here/pgdg.asc" /usr/share/keyrings/pgdg.asc
echo "deb [signed-by=/usr/share/keyrings/pgdg.asc] http://apt.postgresql.org/pub/repos/apt trixie-pgdg main" > /etc/apt/sources.list.d/pgdg.list
apt-get update
apt-get install -y --no-install-recommends ca-certificates curl xz-utils patchelf binutils
packages="libpq5 libreadline8t64 libnuma1 liburing2 libaio1t64 valkey-server valkey-tools libjemalloc2 liblzf1 liblua5.1-0 libhiredis1.1.0 libatomic1 libncurses6 libxslt1.1"
for version in $POSTGRES; do packages="$packages postgresql-$version postgresql-client-$version"; done
mkdir debs root
chmod 0777 debs
# shellcheck disable=SC2086
(cd debs && apt-get download $packages)
for deb in debs/*.deb; do dpkg-deb -x "$deb" root; done

mkdir -p "$out/lib/postgresql" "$out/share/postgresql" "$out/bin" "$out/libexec" "$notices"
# What PostgreSQL looks for beside its programs: both folders keep their places to each other
for version in $POSTGRES; do
  mkdir -p "$out/lib/postgresql/$version/bin"
  # A dump and its restore are for the version that wrote it; the other programs work with all
  for name in postgres initdb psql pg_dump pg_dumpall pg_restore; do cp "root/usr/lib/postgresql/$version/bin/$name" "$out/lib/postgresql/$version/bin/"; done
  cp -r "root/usr/lib/postgresql/$version/lib" "$out/lib/postgresql/$version/lib"
  rm -rf "$out/lib/postgresql/$version/lib/bitcode" "$out/lib/postgresql/$version/lib/pgxs" "$out/lib/postgresql/$version/lib/"llvmjit*
  cp -r "root/usr/share/postgresql/$version" "$out/share/postgresql/$version"
  rm -rf "$out/share/postgresql/$version/man" "$out/share/postgresql/$version/tsearch_data/"*.sample
done
for name in createdb dropdb createuser dropuser pg_isready vacuumdb reindexdb clusterdb pgbench; do
  cp "root/usr/lib/postgresql/$CLIENT/bin/$name" "$out/lib/postgresql/$CLIENT/bin/"
done

case $arch in
  amd64) name=$MYSQL_AMD64 sha=$MYSQL_AMD64_SHA256 ;;
  arm64) name=$MYSQL_ARM64 sha=$MYSQL_ARM64_SHA256 ;;
  *) echo "no MySQL for $arch" >&2; exit 1 ;;
esac
# A version moves into the archives when the next one is out
curl -fsSL --retry 3 -o mysql.tar.xz "https://cdn.mysql.com/Downloads/MySQL-8.4/$name.tar.xz" ||
  curl -fsSL --retry 3 -o mysql.tar.xz "https://cdn.mysql.com/archives/mysql-8.4/$name.tar.xz"
echo "$sha  mysql.tar.xz" | sha256sum -c -
mkdir mysql
tar -xJf mysql.tar.xz -C mysql --strip-components=1 --no-same-owner "$name/bin/mysqld" "$name/bin/mysql" "$name/bin/mysqldump" "$name/bin/mysqladmin" \
  "$name/bin/mysqlimport" "$name/bin/mysqlshow" "$name/bin/mysqlcheck" "$name/lib/private" "$name/share" "$name/LICENSE"
mkdir -p "$out/mysql/lib"
cp -r mysql/bin mysql/share "$out/mysql/"
# Its messages in English alone
for folder in "$out"/mysql/share/*/; do case $(basename "$folder") in english | charsets) ;; *) rm -rf "$folder" ;; esac; done
# The libraries that its programs ask for, and those that these ask for
private() { patchelf --print-needed "$1" | while read -r lib; do [ ! -e "mysql/lib/private/$lib" ] || [ -e "$out/mysql/lib/$lib" ] || { cp -L "mysql/lib/private/$lib" "$out/mysql/lib/"; private "mysql/lib/private/$lib"; }; done; }
for file in "$out"/mysql/bin/*; do private "$file"; done

cp -L root/usr/bin/valkey-server root/usr/bin/valkey-cli "$out/libexec/"
for lib in libpq.so.5 libreadline.so.8 libnuma.so.1 liburing.so.2 libjemalloc.so.2 liblzf.so.1 liblua5.1.so.0 libhiredis.so.1 libhiredis_ssl.so.1 libatomic.so.1 libncurses.so.6 libxslt.so.1; do
  cp -L "root/usr/lib/"*"-linux-gnu/$lib" "$out/lib/$lib"
done
# Debian gave the library another name when the time in it became larger; for programs of 64 bits it is the same one
cp -L root/usr/lib/*-linux-gnu/libaio.so.1t64 "$out/lib/libaio.so.1"

for file in "$out"/lib/postgresql/*/bin/*; do patchelf --force-rpath --set-rpath '$ORIGIN/../../..' "$file"; done
for file in "$out"/mysql/bin/*; do patchelf --force-rpath --set-rpath '$ORIGIN/../lib:$ORIGIN/../../lib' "$file"; done
for file in "$out"/libexec/*; do patchelf --force-rpath --set-rpath '$ORIGIN/../lib' "$file"; done
find "$out" -type f \( -name '*.so*' -o -path '*/bin/*' -o -path '*/libexec/*' \) -exec strip --strip-unneeded {} + 2> /dev/null || true

# The programs that commands find: the runner leads to them while the workspace has the database (apps/cloud-runner/src/side-services)
for name in psql pg_dump pg_dumpall pg_restore createdb dropdb createuser dropuser pg_isready vacuumdb reindexdb clusterdb pgbench; do ln -s "../lib/postgresql/$CLIENT/bin/$name" "$out/bin/$name"; done
for name in mysql mysqldump mysqladmin mysqlimport mysqlshow mysqlcheck; do ln -s "../mysql/bin/$name" "$out/bin/$name"; done
for name in redis-cli valkey-cli; do ln -s ../libexec/valkey-cli "$out/bin/$name"; done
find "$out" -type d -exec chmod 0755 {} +
find "$out" -type f -exec chmod go+rX,go-w {} +

for deb in debs/*.deb; do
  name=$(dpkg-deb -f "$deb" Package)
  cp -L "root/usr/share/doc/$name/copyright" "$notices/$name" 2> /dev/null || :
done
cp mysql/LICENSE "$notices/mysql"

{
  for deb in debs/postgresql-[0-9]*.deb debs/postgresql-client-*.deb debs/valkey-server_*.deb; do dpkg-deb -W --showformat='${Package} ${Version}\n' "$deb"; done
  echo "mysql $MYSQL_VERSION"
} > "$out/VERSIONS"
cd /
rm -rf "$work"
