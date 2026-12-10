#!/bin/sh
# Versionsnummer hochzählen und überall gleich setzen (gegen Discords Zwischenspeicher).
cd "$(dirname "$0")"
V=$(grep -o 'app.js?v=[0-9]*' index.html | grep -o '[0-9]*$')
N=$((V + 1))
sed -i -E "s#\.js\?v=[0-9]+#.js?v=$N#g" index.html app.js
echo "Version $N"
