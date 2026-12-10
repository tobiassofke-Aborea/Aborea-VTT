#!/bin/sh
# Versionsnummer in index.html und app.js hochzählen (gegen Discords Zwischenspeicher).
cd "$(dirname "$0")"
V=$(grep -o 'app.js?v=[0-9]*' index.html | grep -o '[0-9]*$')
N=$((V + 1))
sed -i "s#app.js?v=$V#app.js?v=$N#" index.html
sed -i "s#\.js?v=$V'#.js?v=$N'#g" app.js
echo "Version $N"
