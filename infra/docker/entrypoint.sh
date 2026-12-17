#!/bin/bash
set -e

cleanup() {
    echo "Shutting down..."
    kill "$SERVER_PID" "$NGINX_PID" 2>/dev/null || true
    wait "$SERVER_PID" "$NGINX_PID" 2>/dev/null || true
    exit 0
}

trap cleanup TERM INT

# Start the Rust API server
amaterasu-server &
SERVER_PID=$!

# Start nginx in foreground mode (but backgrounded so we can wait)
nginx -g 'daemon off;' &
NGINX_PID=$!

# Wait for either process to exit — if one dies, bring down the container
wait -n "$SERVER_PID" "$NGINX_PID" 2>/dev/null
EXIT_CODE=$?

echo "Process exited with code $EXIT_CODE, shutting down..."
cleanup
exit $EXIT_CODE
