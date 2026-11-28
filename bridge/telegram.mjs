// Telegram as a second screen for the same card. Zero deps: plain fetch to the Bot API, long polling
// (no public webhook). Only the one chat in TELEGRAM_CHAT_ID can answer; everything else is ignored.
// Off unless TELEGRAM_BOT_TOKEN is set. The token is never logged.
import { transcribeFile, sttProvider } from './stt.mjs';

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
let CHAT = process.env.TELEGRAM_CHAT_ID;
const api = (m) => `https://api.telegram.org/bot${TOKEN}/${m}`;

export const telegramOn = () => Boolean(TOKEN && CHAT);

async function call(method, body) {
  const r = await fetch(api(method), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(35000),
  });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) throw new Error(`telegram ${method}: ${j.description ?? r.status}`);
  return j.result;
}

const short = (id) => id.slice(0, 8);
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

function cardText(r) {
  if (r.kind === 'done') {
    return `<b>AGENT PAGER</b> · ${esc(r.repo)} · <b>[DONE]</b>\nClaude finished:\n${esc(r.summary)}\n\n` +
      `<i>Reply with the next task (text or voice) to keep it going.</i>`;
  }
  const head = r.kind === 'failure' ? 'STEP FAILED' : `${r.tool} wants to run`;
  const diff = r.detail?.length ? `\n<pre>${esc(r.detail.slice(0, 12).join('\n'))}${r.detail.length > 12 ? '\n...' : ''}</pre>` : '';
  return `<b>AGENT PAGER</b> · ${esc(r.repo)} · <b>[${r.risk}]</b>\n${esc(head)}:\n<code>${esc(r.summary)}</code>${diff}\n` +
    `Risk ${r.risk}: ${esc(r.why)}\n\n<i>Reply to this message (text or voice) to send a ${r.kind === 'failure' ? 'hint' : 'fix'}.</i>`;
}

function keyboard(r) {
  const s = short(r.id);
  if (r.kind === 'failure') return { inline_keyboard: [[{ text: 'Dismiss', callback_data: `ok:${s}` }]] };
  if (r.kind === 'done') return { inline_keyboard: [[{ text: 'Close', callback_data: `ok:${s}` }]] };
  return { inline_keyboard: [[{ text: '✅ Approve', callback_data: `ok:${s}` }, { text: '⛔ Deny', callback_data: `no:${s}` }]] };
}

/**
 * @param {{ lookup: (short: string) => object|undefined, decide: (id: string, d: 'allow'|'deny', msg?: string, via?: string) => boolean,
 *           fixDecision: (r: object) => 'allow'|'deny' }} hub
 */
export function startTelegram(hub) {
  if (!TOKEN) { console.log('[telegram] off (no TELEGRAM_BOT_TOKEN in .env)'); return { post() {}, done() {} }; }
  const sent = new Map(); // request id -> message_id
  const byMsg = new Map(); // message_id -> request id
  let offset = 0;

  async function handle(u) {
    const chatId = String(u.message?.chat.id ?? u.callback_query?.message?.chat.id ?? '');
    if (!CHAT) {
      // First run: the first private message tells us the owner's chat id. Printed once so it can go in .env.
      if (u.message?.chat.type === 'private') {
        CHAT = chatId;
        console.log(`[telegram] paired with chat ${CHAT}. Put TELEGRAM_CHAT_ID=${CHAT} in .env to keep it.`);
        await call('sendMessage', { chat_id: CHAT, text: 'Agent Pager paired. Agent requests will show up here too.' });
      }
      return;
    }
    if (chatId !== CHAT) return; // not the owner
    if (u.callback_query) {
      const [act, s] = String(u.callback_query.data).split(':');
      const r = hub.lookup(s);
      const ok = r ? hub.decide(r.id, act === 'ok' ? 'allow' : 'deny', undefined, 'telegram') : false;
      await call('answerCallbackQuery', { callback_query_id: u.callback_query.id, text: ok ? 'Sent' : 'Too late: already decided' }).catch(() => {});
      return;
    }
    const m = u.message;
    const reqId = m?.reply_to_message ? byMsg.get(m.reply_to_message.message_id) : undefined;
    if (!reqId) return;
    const r = hub.lookup(short(reqId));
    if (!r) { await call('sendMessage', { chat_id: CHAT, text: 'Too late: that request was already decided.', reply_to_message_id: m.message_id }).catch(() => {}); return; }
    let fix = m.text?.trim();
    if (!fix && m.voice) {
      if (!sttProvider()) { await call('sendMessage', { chat_id: CHAT, text: 'Voice fixes need a speech-to-text key in .env. Type the fix instead.' }); return; }
      const f = await call('getFile', { file_id: m.voice.file_id });
      const audio = Buffer.from(await (await fetch(`https://api.telegram.org/file/bot${TOKEN}/${f.file_path}`)).arrayBuffer());
      fix = await transcribeFile(audio, 'audio/ogg');
    }
    if (fix) hub.decide(r.id, hub.fixDecision(r), fix.slice(0, 300), 'telegram');
  }

  (async function poll() {
    for (;;) {
      try {
        const ups = await call('getUpdates', { offset, timeout: 25, allowed_updates: ['message', 'callback_query'] });
        for (const u of ups) { offset = u.update_id + 1; await handle(u).catch((e) => console.log(`[telegram] ${e.message}`)); }
      } catch (e) {
        console.log(`[telegram] poll error: ${e.message}`);
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  })();
  console.log(`[telegram] on${CHAT ? '' : ' (send the bot any message to pair)'}`);

  return {
    async post(r) {
      if (!CHAT) return;
      try {
        const msg = await call('sendMessage', { chat_id: CHAT, text: cardText(r), parse_mode: 'HTML', reply_markup: keyboard(r) });
        sent.set(r.id, msg.message_id);
        byMsg.set(msg.message_id, r.id);
      } catch (e) { console.log(`[telegram] ${e.message}`); }
    },
    async done(r, out) {
      const mid = sent.get(r.id);
      if (!mid) return;
      sent.delete(r.id);
      const where = { glasses: 'on the glasses', telegram: 'in Telegram', timeout: 'by timeout (no answer)', closed: '(agent cancelled)' }[out.via] ?? `via ${out.via}`;
      const verdict = r.kind === 'failure' ? (out.message ? 'HINT SENT' : 'DISMISSED')
        : r.kind === 'done' ? (out.message ? 'NEXT TASK SENT' : 'CLOSED')
        : out.message ? 'FIX SENT' : out.decision === 'allow' ? 'APPROVED' : 'DENIED';
      const text = `<b>${verdict}</b> ${esc(where)}\n<code>${esc(r.summary)}</code>${out.message && out.via !== 'timeout' && out.via !== 'closed' ? `\n${r.kind === 'done' ? 'Task' : 'Fix'}: ${esc(out.message)}` : ''}`;
      await call('editMessageText', { chat_id: CHAT, message_id: mid, text, parse_mode: 'HTML' }).catch(() => {});
    },
  };
}
