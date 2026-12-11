const assert = require('node:assert/strict');
const http = require('node:http');
const { spawn } = require('node:child_process');
const path = require('node:path');

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve(server.address().port);
    });
  });
}
function close(server) {
  return new Promise(resolve => {
    if (!server.listening) return resolve();
    server.close(() => resolve());
  });
}
async function waitForHealth(url, child) {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error('سرور قبل از آماده‌شدن متوقف شد.');
    try {
      const response = await fetch(`${url}/health`);
      if (response.ok) return;
    } catch (_) {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('سرور در زمان مقرر آماده نشد.');
}

(async () => {
  let backend;
  const provider = http.createServer((req, res) => {
    let raw = '';
    req.on('data', chunk => raw += chunk);
    req.on('end', () => {
      if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
        res.writeHead(404).end('{}');
        return;
      }
      assert.equal(req.headers.authorization, 'Bearer smoke-test-key');
      const body = JSON.parse(raw || '{}');
      assert.equal(body.model, 'smoke-test-model');
      const last = body.messages.at(-1);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: `تست خودکار موفق: ${last.content}` } }] }));
    });
  });

  try {
    const providerPort = await listen(provider);
    const actualPort = await new Promise((resolve, reject) => {
      const probe = http.createServer();
      probe.once('error', reject);
      probe.listen(0, '127.0.0.1', () => {
        const port = probe.address().port;
        probe.close(error => error ? reject(error) : resolve(port));
      });
    });

    backend = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
      cwd: __dirname,
      env: {
        ...process.env,
        PORT: String(actualPort),
        AI_API_KEY: 'smoke-test-key',
        AI_BASE_URL: `http://127.0.0.1:${providerPort}/v1`,
        AI_MODEL: 'smoke-test-model',
        ORBIT_MODE: 'web'
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let log = '';
    backend.stdout.on('data', chunk => log += chunk.toString());
    backend.stderr.on('data', chunk => log += chunk.toString());
    const base = `http://127.0.0.1:${actualPort}`;
    await waitForHealth(base, backend);

    const root = await fetch(base);
    assert.equal(root.headers.get('content-type'), 'text/html; charset=utf-8');
    const homepage = await root.text();
    assert.match(homepage, /ORBIT AI/);

    const info = await fetch(`${base}/api/info`);
    assert.deepEqual(await info.json(), { name: 'ORBIT AI API', status: 'online', commandConsole: true });

    const health = await fetch(`${base}/health`);
    assert.deepEqual(await health.json(), { ok: true });

    const chat = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'سلام' }] })
    });
    assert.equal(chat.status, 200);
    assert.deepEqual(await chat.json(), { reply: 'تست خودکار موفق: سلام' });

    const invalid = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [] })
    });
    assert.equal(invalid.status, 400);

    const missing = await fetch(`${base}/not-a-route`);
    assert.equal(missing.status, 404);

    // Exercise the actual Node.js command interface against the running test server.
    const cli = spawn(process.execPath, [path.join(__dirname, 'cli.js')], {
      cwd: __dirname,
      env: { ...process.env, ORBIT_API_URL: base },
      stdio: ['pipe', 'pipe', 'pipe']
    });
    let cliOutput = '';
    cli.stdout.on('data', chunk => cliOutput += chunk.toString());
    cli.stderr.on('data', chunk => cliOutput += chunk.toString());
    const waitFor = async (predicate, description) => {
      const deadline = Date.now() + 5000;
      while (!predicate()) {
        if (cli.exitCode !== null) throw new Error(`CLI exited before ${description}: ${cliOutput}`);
        if (Date.now() > deadline) throw new Error(`CLI timed out waiting for ${description}: ${cliOutput}`);
        await new Promise(resolve => setTimeout(resolve, 25));
      }
    };
    const cliExit = new Promise((resolve, reject) => {
      cli.once('error', reject);
      cli.once('exit', code => resolve(code));
    });
    await waitFor(() => (cliOutput.match(/شما > /g) || []).length >= 1, 'first prompt');
    cli.stdin.write('/status\n');
    await waitFor(() => (cliOutput.match(/شما > /g) || []).length >= 2, 'second prompt');
    cli.stdin.write('سلام\n');
    await waitFor(() => cliOutput.includes('تست خودکار موفق: سلام'), 'mock AI response');
    await waitFor(() => (cliOutput.match(/شما > /g) || []).length >= 3, 'third prompt');
    cli.stdin.write('/exit\n');
    const cliCode = await Promise.race([
      cliExit,
      new Promise((_, reject) => setTimeout(() => { cli.kill(); reject(new Error('محیط فرمان در زمان مقرر متوقف نشد.')); }, 5000))
    ]);
    assert.equal(cliCode, 0, `CLI exited with ${cliCode}: ${cliOutput}`);
    assert.match(cliOutput, /وضعیت سرور: آنلاین/);
    assert.match(cliOutput, /تست خودکار موفق: سلام/);

    console.log('PASS: Node.js host mode, homepage, API info, health, mock AI chat, validation, 404, and CLI console.');
  } finally {
    if (backend && backend.exitCode === null) backend.kill();
    await close(provider);
  }
})().catch(error => {
  console.error('FAIL:', error.message);
  process.exitCode = 1;
});
