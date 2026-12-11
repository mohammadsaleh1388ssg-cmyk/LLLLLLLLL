const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

// Load simple KEY=VALUE settings from .env without requiring external packages.
function loadEnvFile() {
  const file = path.join(__dirname, '..', '.env');
  if (!fs.existsSync(file)) return;
  for (const rawLine of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const separator = line.indexOf('=');
    if (separator < 1) continue;
    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (key && process.env[key] === undefined) process.env[key] = value;
  }
}
loadEnvFile();

const PORT = Number(process.env.PORT) || 3000;
const BODY_LIMIT = 1024 * 1024;
const RATE_LIMIT = 30;
const RATE_WINDOW_MS = 60_000;
const requestCounts = new Map();

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  res.end(JSON.stringify(payload));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    let tooLarge = false;
    req.setEncoding('utf8');
    req.on('data', chunk => {
      if (tooLarge) return;
      body += chunk;
      if (Buffer.byteLength(body, 'utf8') > BODY_LIMIT) {
        tooLarge = true;
        body = '';
      }
    });
    req.on('end', () => {
      if (tooLarge) {
        reject(Object.assign(new Error('حجم درخواست بیش از حد مجاز است.'), { statusCode: 413 }));
        return;
      }
      try { resolve(JSON.parse(body || '{}')); }
      catch (_) { reject(Object.assign(new Error('ساختار JSON درخواست معتبر نیست.'), { statusCode: 400 })); }
    });
    req.on('error', reject);
  });
}

function isRateLimited(req) {
  const now = Date.now();
  const ip = req.socket.remoteAddress || 'unknown';
  const entry = requestCounts.get(ip);
  if (requestCounts.size > 10_000) {
    for (const [address, record] of requestCounts) {
      if (now - record.start >= RATE_WINDOW_MS) requestCounts.delete(address);
    }
  }
  if (!entry || now - entry.start >= RATE_WINDOW_MS) {
    requestCounts.set(ip, { start: now, count: 1 });
    return false;
  }
  entry.count += 1;
  return entry.count > RATE_LIMIT;
}

async function handleChat(req, res) {
  if (isRateLimited(req)) {
    return sendJson(res, 429, { error: 'تعداد درخواست‌ها زیاد است؛ یک دقیقه بعد دوباره تلاش کنید.' });
  }
  let body;
  try { body = await readJson(req); }
  catch (error) { return sendJson(res, error.statusCode || 400, { error: error.message }); }

  if (!Array.isArray(body.messages) || body.messages.length === 0 || body.messages.length > 30) {
    return sendJson(res, 400, { error: 'messages باید آرایه‌ای با ۱ تا ۳۰ پیام باشد.' });
  }
  const messages = body.messages.slice(-20);
  for (const message of messages) {
    if (!message || !['user', 'assistant'].includes(message.role) || typeof message.content !== 'string') {
      return sendJson(res, 400, { error: 'ساختار یکی از پیام‌ها معتبر نیست.' });
    }
    if (message.content.length > 12000) {
      return sendJson(res, 400, { error: 'طول هر پیام نباید بیشتر از ۱۲۰۰۰ نویسه باشد.' });
    }
  }
  if (!messages.some(message => message.role === 'user')) {
    return sendJson(res, 400, { error: 'حداقل یک پیام کاربر لازم است.' });
  }
  if (!process.env.AI_API_KEY) {
    return sendJson(res, 503, { error: 'کلید AI_API_KEY روی سرور تنظیم نشده است. فایل .env را بررسی کنید.' });
  }

  const base = (process.env.AI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const model = process.env.AI_MODEL || 'gpt-4o-mini';
  try {
    const upstream = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.AI_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: process.env.AI_SYSTEM_PROMPT || 'تو ORBIT AI هستی؛ دستیار مفید، دقیق و خوش‌برخورد. به زبان کاربر پاسخ بده و معمولاً فارسی صحبت کن.' },
          ...messages
        ],
        temperature: 0.7
      }),
      signal: AbortSignal.timeout(45_000)
    });
    let data;
    try { data = await upstream.json(); }
    catch (_) { return sendJson(res, 502, { error: 'پاسخ سرویس هوش مصنوعی قابل خواندن نبود.' }); }
    if (!upstream.ok) {
      const detail = data?.error?.message;
      return sendJson(res, 502, { error: typeof detail === 'string' ? detail.slice(0, 500) : 'سرویس هوش مصنوعی درخواست را نپذیرفت.' });
    }
    const reply = data?.choices?.[0]?.message?.content;
    if (typeof reply !== 'string' || !reply.trim()) {
      return sendJson(res, 502, { error: 'مدل پاسخ متنی معتبری برنگرداند.' });
    }
    return sendJson(res, 200, { reply });
  } catch (error) {
    const timedOut = error.name === 'TimeoutError';
    return sendJson(res, timedOut ? 504 : 502, {
      error: timedOut ? 'مهلت پاسخ سرویس هوش مصنوعی تمام شد.' : 'اتصال به سرویس هوش مصنوعی برقرار نشد.'
    });
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    return res.end();
  }
  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
    const pagePath = path.join(__dirname, 'public', 'index.html');
    try {
      const html = fs.readFileSync(pagePath);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end(html);
    } catch (error) {
      console.error('Unable to load web interface:', error.message);
      return sendJson(res, 500, { error: 'فایل رابط وب روی سرور پیدا نشد.' });
    }
  }
  if (req.method === 'GET' && url.pathname === '/api/info') {
    return sendJson(res, 200, { name: 'ORBIT AI API', status: 'online', commandConsole: true });
  }
  if (req.method === 'GET' && url.pathname === '/health') {
    return sendJson(res, 200, { ok: true });
  }
  if (req.method === 'POST' && url.pathname === '/api/chat') {
    return handleChat(req, res);
  }
  return sendJson(res, 404, { error: 'مسیر موردنظر پیدا نشد.' });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`ORBIT AI server listening on port ${PORT}`);
});
