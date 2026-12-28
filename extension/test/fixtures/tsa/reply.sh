#!/bin/sh
# Usage: reply.sh <query.der> <reply.der>  (signs with the test TSA)
cd "$(dirname "$0")" && { [ -f serial ] || echo 01 > serial; } && openssl ts -reply -config tsa.cnf -queryfile "$1" -out "$2" 2>/dev/null
