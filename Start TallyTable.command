#!/bin/bash
# Double-click this file in Finder to start TallyTable on this Mac.
# It starts MySQL (if needed), updates the database without losing data,
# builds the app, starts the server and opens it in the browser.
cd "$(dirname "$0")"
ROOT="$(pwd)"
echo "=== TallyTable ==="

# 1. MySQL
if ! (echo > /dev/tcp/127.0.0.1/3306) 2>/dev/null; then
  echo "Starting MySQL..."
  if command -v brew >/dev/null; then brew services start mysql >/dev/null 2>&1 || brew services start mysql@8.0 >/dev/null 2>&1; fi
  [ -x /usr/local/mysql/support-files/mysql.server ] && sudo /usr/local/mysql/support-files/mysql.server start
  for i in $(seq 1 20); do (echo > /dev/tcp/127.0.0.1/3306) 2>/dev/null && break; sleep 1; done
fi
if ! (echo > /dev/tcp/127.0.0.1/3306) 2>/dev/null; then
  echo "MySQL is not running. Start it (System Settings > MySQL, or 'brew services start mysql') and double-click this file again."
  read -n 1 -p "Press any key to close."; exit 1
fi

# 2. Backend packages + database
cd "$ROOT/backend"
[ -f .env ] || cp .env.example .env
[ -d node_modules ] || npm install
node scripts/migrate.js
if [ $? -eq 2 ]; then
  echo "No database yet - creating it with the demo restaurant set-up..."
  npm run db:setup && npm run db:seed
fi

# 3. Frontend build (served by the API server on port 4000)
cd "$ROOT/frontend"
[ -d node_modules ] || npm install
npm run build || { read -n 1 -p "Build failed. Press any key to close."; exit 1; }

# 4. Start the server and open the browser
cd "$ROOT/backend"
lsof -ti tcp:4000 | xargs kill 2>/dev/null
( sleep 3; open "http://localhost:4000" ) &
echo "TallyTable is running at http://localhost:4000  (close this window to stop it)"
npm start
