#!/bin/sh
exec sh "$(dirname "$0")/../../hooks/secret-scan.sh" staged
