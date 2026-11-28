// Loads .env (next to package.json) into process.env without printing anything. Zero deps.
// Keys are taken ONLY from this project's .env, never inherited from the shell: a global
// TELEGRAM_BOT_TOKEN belongs to some other bot, and long-polling it would steal that bot's messages.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const PROJECT_ONLY = ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID', 'GEMINI_API_KEY', 'OPENAI_API_KEY'];
const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const fromFile = {};
try {
  for (const line of readFileSync(join(root, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!m || line.trimStart().startsWith('#')) continue;
    const v = m[2].replace(/^["']|["']$/g, '');
    if (v) fromFile[m[1]] = v;
  }
} catch { /* no .env: everything optional stays off */ }

const testMode = process.env.PAGER_TEST === '1';
for (const k of PROJECT_ONLY) delete process.env[k];
for (const [k, v] of Object.entries(fromFile)) {
  if (testMode && PROJECT_ONLY.includes(k)) continue; // tests never touch real services
  if (PROJECT_ONLY.includes(k) || process.env[k] === undefined) process.env[k] = v;
}
