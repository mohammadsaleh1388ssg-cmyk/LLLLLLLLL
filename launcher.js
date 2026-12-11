'use strict';
const { spawn } = require('node:child_process');
const path = require('node:path');

const serverFile = path.join(__dirname, 'server.js');
const cliFile = path.join(__dirname, 'cli.js');
const port = Number(process.env.PORT) || 3000;
const healthUrl = `http://127.0.0.1:${port}/health`;
let serverProcess;
let shuttingDown = false;

function stopServer() {
  if (shuttingDown) return;
  shuttingDown = true;
  if (serverProcess && serverProcess.exitCode === null) serverProcess.kill();
}

async function waitForServer() {
  const end = Date.now() + 15000;
  while (Date.now() < end) {
    if (serverProcess.exitCode !== null) throw new Error('سرور پیش از آماده‌شدن متوقف شد.');
    try {
      const response = await fetch(healthUrl, { signal: AbortSignal.timeout(1000) });
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('سرور در ۱۵ ثانیه آماده نشد؛ ممکن است پورت در حال استفاده باشد.');
}

(async () => {
  console.log('در حال راه‌اندازی سرور ORBIT AI...');
  serverProcess = spawn(process.execPath, [serverFile], {
    cwd: __dirname,
    env: process.env,
    stdio: 'inherit'
  });
  serverProcess.on('error', error => console.error('خطای اجرای سرور:', error.message));
  await waitForServer();
  console.log('سرور آماده شد؛ ورود به محیط فرمان هوش مصنوعی...');
  const cli = spawn(process.execPath, [cliFile], {
    cwd: __dirname,
    env: { ...process.env, ORBIT_API_URL: `http://127.0.0.1:${port}` },
    stdio: 'inherit'
  });
  const code = await new Promise(resolve => {
    cli.on('error', error => { console.error('خطای اجرای محیط فرمان:', error.message); resolve(1); });
    cli.on('exit', (exitCode, signal) => resolve(exitCode ?? (signal ? 1 : 0)));
  });
  stopServer();
  process.exitCode = code;
})().catch(error => {
  console.error('[خطا]', error.message);
  stopServer();
  process.exitCode = 1;
});

process.on('SIGINT', () => { stopServer(); process.exit(130); });
process.on('SIGTERM', () => { stopServer(); process.exit(143); });
