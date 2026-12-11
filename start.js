'use strict';

// One Node.js entry point for both interactive Node terminals and web hosts.
// - Interactive terminal: launch the local HTTP server, then open the CLI chat.
// - Hosting/non-interactive process: keep only the HTTP server in the foreground.
const { spawn } = require('node:child_process');
const path = require('node:path');

const mode = String(process.env.ORBIT_MODE || 'auto').toLowerCase();
const hasTerminal = Boolean(process.stdin.isTTY && process.stdout.isTTY);
const useConsole = mode === 'console' || (mode === 'auto' && hasTerminal);

if (mode !== 'auto' && mode !== 'console' && mode !== 'web') {
  console.error('ORBIT_MODE must be one of: auto, console, web');
  process.exit(2);
}

if (!useConsole) {
  // server.js loads the root .env file itself and listens on process.env.PORT.
  require('./server.js');
} else {
  const child = spawn(process.execPath, [path.join(__dirname, 'launcher.js')], {
    cwd: __dirname,
    env: process.env,
    stdio: 'inherit'
  });

  child.on('error', error => {
    console.error('[ORBIT AI] Could not start command console:', error.message);
    process.exitCode = 1;
  });
  child.on('exit', (code, signal) => {
    process.exitCode = code ?? (signal ? 1 : 0);
  });

  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      if (child.exitCode === null) child.kill(signal);
    });
  }
}
