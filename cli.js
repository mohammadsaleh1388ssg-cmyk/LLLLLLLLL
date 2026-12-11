'use strict';
const readline = require('node:readline/promises');
const { stdin, stdout } = require('node:process');

const API_URL = (process.env.ORBIT_API_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const rl = readline.createInterface({ input: stdin, output: stdout });
const history = [];

function banner() {
  console.clear?.();
  console.log('\n' + '='.repeat(58));
  console.log('                 ORBIT AI  |  COMMAND');
  console.log('='.repeat(58));
  console.log('محیط فرمان هوش مصنوعی آماده است. پیام خود را وارد کنید.');
  console.log('دستورات: /help راهنما  |  /clear پاک‌کردن گفتگو  |  /status وضعیت  |  /exit خروج');
  console.log('-'.repeat(58));
}

async function showStatus() {
  try {
    const response = await fetch(`${API_URL}/health`, { signal: AbortSignal.timeout(5000) });
    const data = await response.json();
    console.log(response.ok && data.ok ? 'وضعیت سرور: آنلاین ✅' : 'وضعیت سرور: نامشخص ⚠️');
  } catch {
    console.log('وضعیت سرور: در دسترس نیست ❌');
  }
}

async function askAI(text) {
  history.push({ role: 'user', content: text });
  try {
    const response = await fetch(`${API_URL}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: history }),
      signal: AbortSignal.timeout(50000)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      history.pop();
      console.log(`\n[خطا] ${data.error || `پاسخ سرور ناموفق بود (${response.status})`}`);
      if (response.status === 503) console.log('راهنما: کلید API را در فایل .env کنار start.bat تنظیم و برنامه را دوباره اجرا کنید.');
      return;
    }
    if (typeof data.reply !== 'string' || !data.reply.trim()) {
      history.pop();
      console.log('\n[خطا] پاسخ معتبر از سرور دریافت نشد.');
      return;
    }
    history.push({ role: 'assistant', content: data.reply });
    console.log(`\nORBIT AI >\n${data.reply}\n`);
  } catch (error) {
    history.pop();
    console.log(`\n[خطا] اتصال به سرور برقرار نشد: ${error.message}`);
  }
}

async function main() {
  banner();
  await showStatus();
  while (true) {
    let input;
    try { input = (await rl.question('\nشما > ')).trim(); }
    catch { break; }
    if (!input) continue;
    if (input === '/exit' || input === '/quit') break;
    if (input === '/help') {
      console.log('\nراهنما:\n- متن پیام را بنویسید و Enter بزنید.\n- /clear گفتگوی فعلی را پاک می‌کند.\n- /status وضعیت سرور را بررسی می‌کند.\n- /exit از محیط فرمان خارج می‌شود.');
      continue;
    }
    if (input === '/clear') { history.length = 0; console.log('گفتگو پاک شد.'); continue; }
    if (input === '/status') { await showStatus(); continue; }
    if (input.startsWith('/')) { console.log('دستور ناشناخته است. برای راهنما /help را وارد کنید.'); continue; }
    await askAI(input);
  }
  rl.close();
  console.log('\nاز ORBIT AI استفاده کردید. بدرود!');
}

main().catch(error => {
  console.error('خطای اجرای محیط فرمان:', error);
  rl.close();
  process.exitCode = 1;
});
