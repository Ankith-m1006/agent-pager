// Agent Pager: G2 glasses side (runs in the Even App WebView / simulator).
// Shows one pending agent request as a card. TAP = approve, DOUBLE TAP = deny,
// HOLD = speak a fix (or pick a preset with a swipe). No answer before the deadline = DENY
// (the bridge enforces it too). A failed step shows as a notice: TAP = dismiss, HOLD = send a hint.
import {
  waitForEvenAppBridge,
  OsEventTypeList,
  StartUpPageCreateResult,
  TextContainerProperty,
  CreateStartUpPageContainer,
  RebuildPageContainer,
  TextContainerUpgrade,
  AudioInputSource,
  type EvenAppBridge,
  type EvenHubEvent,
} from '@evenrealities/even_hub_sdk';

export type Risk = 'LOW' | 'MED' | 'HIGH' | 'FAIL' | 'DONE';
export interface PagerRequest {
  id: string;
  kind: 'permission' | 'failure' | 'done';
  detail?: string[];  // the change itself for Edit/Write ("+ line" / "- line"), paged with a swipe
  tool: string;      // e.g. Bash, Edit, Write
  summary: string;   // what it wants to run (or what failed), already shortened
  repo: string;
  risk: Risk;
  why: string;       // one-line reason for the risk level
  expiresAt: number; // epoch ms; after this the bridge answers DENY (permission) or closes the notice (failure)
}
type Decision = 'allow' | 'deny';

const params = new URLSearchParams(location.search);
const MOCK = params.get('mock') === '1';
const BRIDGE = params.get('bridge') ?? 'http://localhost:8787';
const CLICK_WAIT_MS = 350; // wait this long after a tap in case it is a double tap
const ARM_MS = 800;        // a card must be on screen this long before a tap counts
const MAX_REC_BYTES = 16000 * 2 * 15; // 15 s of mic audio

// Preset fixes: work with no network and no speech-to-text, and keep "act in seconds" true.
const PRESETS: Record<PagerRequest['kind'], string[]> = {
  permission: ['Use the dev database, not production.', 'Run the tests first, then ask again.', 'Stop and wait for me.'],
  failure: ['Install the missing package, then retry.', 'Run only the failing test and show me why.', 'Stop and wait for me.'],
  done: ['Run the tests and fix anything red.', 'Commit this with a clear message.', 'Explain what you changed in 3 lines.'],
};
const DIFF_PAGE = 4;         // diff lines per page on the card
const CONFIRM_MS = 5000;     // HIGH risk: second tap must come within this window

// ---------- layout (576 x 288, origin top-left) ----------
const W = 576;
const C_HEAD = { id: 1, name: 'head' };
const C_BODY = { id: 2, name: 'body' };
const C_FOOT = { id: 3, name: 'foot' };

function textBox(c: { id: number; name: string }, y: number, h: number, content: string, opts: Partial<TextContainerProperty> = {}) {
  return new TextContainerProperty({
    xPosition: 0, yPosition: y, width: W, height: h,
    containerID: c.id, containerName: c.name, zOrderIndex: c.id,
    content, isEventCapture: 0, paddingLength: 6, ...opts,
  });
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 3) + '...' : s);

// ---------- state ----------
let bridge: EvenAppBridge;
let current: PagerRequest | null = null;
let shownAt = 0;
let clickTimer: number | undefined;
let pageCreated = false;
const mockQueue: PagerRequest[] = [];
let mode: 'card' | 'listening' | 'fix' | 'confirm' = 'card';
let diffPage = 0;
let confirmUntil = 0;
let queued = 0;
type Stats = { approved: number; denied: number; fixes: number; timedOut: number; tasks: number };
let stats: Stats | null = null;
let fixOptions: string[] = [];
let fixIdx = 0;
let heardNote = '';
let rec: Uint8Array[] = [];
let recBytes = 0;
let sttOn = false;

const badge = () => (queued > 1 ? `  +${queued - 1} waiting` : '');
const head = (r: PagerRequest) => `AGENT PAGER   ${clip(r.repo, 18)}   [${r.risk}]${badge()}`;
const diffPages = (r: PagerRequest) => Math.ceil((r.detail?.length ?? 0) / DIFF_PAGE);

function cardScreen(r: PagerRequest, left: number) {
  if (r.kind === 'failure') {
    return { head: head(r), body: `${r.tool} STEP FAILED:\n> ${clip(r.summary, 110)}`, foot: footer(r, left) };
  }
  if (r.kind === 'done') {
    return { head: head(r), body: `CLAUDE FINISHED:\n${clip(r.summary, 190)}`, foot: footer(r, left) };
  }
  if (mode === 'confirm') {
    return {
      head: head(r),
      body: `HIGH RISK: ${clip(r.why, 40)}\n> ${clip(r.summary, 80)}\n\nTAP AGAIN to approve.\n2xTAP to go back.`,
      foot: footer(r, left),
    };
  }
  const pages = diffPages(r);
  if (pages > 0) {
    const page = r.detail!.slice(diffPage * DIFF_PAGE, diffPage * DIFF_PAGE + DIFF_PAGE).map((l) => clip(l, 60));
    return {
      head: head(r),
      body: `${r.tool} WANTS TO: ${clip(r.summary, 48)}\n${page.join('\n')}\n${pages > 1 ? `[diff ${diffPage + 1}/${pages}  SWIPE for more]` : ''}`,
      foot: footer(r, left),
    };
  }
  return {
    head: head(r),
    body: `${r.tool} WANTS TO RUN:\n> ${clip(r.summary, 80)}\n\nRisk ${r.risk}: ${clip(r.why, 60)}`,
    foot: footer(r, left),
  };
}

function footer(r: PagerRequest, s: number) {
  if (mode === 'listening') return `LISTENING... release to stop   ${s}s`;
  if (mode === 'fix') return `SWIPE pick   TAP send   2xTAP back   ${s}s`;
  if (mode === 'confirm') return `TAP confirm   2xTAP back   ${Math.max(0, Math.ceil((confirmUntil - Date.now()) / 1000))}s`;
  if (r.kind === 'failure') return `TAP dismiss   HOLD hint   ${s}s`;
  if (r.kind === 'done') return `TAP close   HOLD next task   ${s}s`;
  return `TAP ok   2xTAP deny   HOLD fix   ${s}s`;
}

const fixHead = (r: PagerRequest) =>
  r.kind === 'done' ? 'NEXT TASK FOR CLAUDE' : `${r.kind === 'failure' ? 'HINT FOR' : 'FIX FOR'}: ${clip(r.summary, 40)}`;

function idleNote() {
  if (!stats) return 'All quiet. Waiting for your agent.';
  const s = stats;
  const n = s.approved + s.denied + s.fixes + s.timedOut + s.tasks;
  if (!n) return 'All quiet. Waiting for your agent.';
  return `All quiet. Waiting for your agent.\n\nTODAY: ${s.approved} approved  ${s.denied} denied\n${s.fixes} fixes  ${s.tasks} tasks  ${s.timedOut} timed out`;
}

function fixScreen(r: PagerRequest) {
  const lines = fixOptions.map((o, i) => `${i === fixIdx ? '>' : ' '} ${clip(o, 52)}`);
  return { head: fixHead(r), body: (heardNote ? heardNote + '\n' : '') + lines.join('\n'), foot: footer(r, secsLeft(r)) };
}

const $status = document.getElementById('status')!;
const $log = document.getElementById('log')!;
function log(msg: string) {
  const line = `${new Date().toLocaleTimeString()}  ${msg}`;
  console.log('[pager]', msg);
  $log.textContent = line + '\n' + $log.textContent;
}

async function render(head: string, body: string, foot: string) {
  const page = {
    containerTotalNum: 3,
    textObject: [
      textBox(C_HEAD, 0, 44, head, { textColor: 2 }),
      textBox(C_BODY, 46, 190, body, { isEventCapture: 1, textColor: 4 }),
      textBox(C_FOOT, 238, 50, foot, { textColor: 3 }),
    ],
  };
  if (!pageCreated) {
    const res = await bridge.createStartUpPageContainer(new CreateStartUpPageContainer(page));
    log(`createStartUpPageContainer -> ${res}`);
    pageCreated = true;
    // A page already exists (the WebView reloaded while the glasses kept the old one): rebuild it instead.
    if (res !== StartUpPageCreateResult.success) await bridge.rebuildPageContainer(new RebuildPageContainer(page));
  } else {
    await bridge.rebuildPageContainer(new RebuildPageContainer(page));
  }
}

async function showIdle(note = idleNote()) {
  current = null;
  mode = 'card';
  await render('AGENT PAGER', note, MOCK ? 'mock mode' : `bridge ${BRIDGE.replace(/^https?:\/\//, '')}`);
  $status.textContent = 'idle';
  mirror(null);
}

// ---------- phone companion page: the same card + today's history ----------
const $card = document.getElementById('card');
const $hist = document.getElementById('history');
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
function mirror(r: PagerRequest | null) {
  if (!$card) return;
  if (!r) { $card.className = 'card idle'; $card.innerHTML = `<div class="k">Waiting</div><p>${esc(idleNote()).replace(/\n+/g, '<br>')}</p>`; return; }
  const label = { permission: `${r.tool} wants to run`, failure: 'Step failed', done: 'Claude finished' }[r.kind];
  $card.className = `card ${r.risk.toLowerCase()}`;
  $card.innerHTML = `<div class="k">${esc(r.repo)} <span class="risk">${r.risk}</span>${queued > 1 ? ` <span class="q">+${queued - 1}</span>` : ''}</div>
    <div class="label">${esc(label)}</div><code>${esc(r.summary)}</code>
    ${r.detail?.length ? `<pre>${esc(r.detail.slice(0, 14).join('\n'))}</pre>` : ''}
    <div class="why">${esc(r.why)}</div><div class="hint">Answer on your glasses: ${esc(footer(r, secsLeft(r)).replace(/\s+\d+s$/, ''))}</div>`;
}
async function refreshHistory() {
  if (!$hist || MOCK) return;
  try {
    const j = await (await fetch(`${BRIDGE}/api/history`)).json();
    stats = j.stats ?? stats;
    $hist.innerHTML = (j.history as Array<{ kind: string; decision: string; message: string | null; via: string; summary: string; at: number }>)
      .slice(0, 8).map((h) => {
        const what = h.kind === 'done' ? (h.message ? 'next task' : 'closed') : h.kind === 'failure' ? (h.message ? 'hint' : 'dismissed')
          : h.message ? 'fix' : h.decision === 'allow' ? 'approved' : 'denied';
        return `<li><b>${what}</b> <span>${esc(h.via)} · ${new Date(h.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span><br><code>${esc(h.summary)}</code>${h.message && h.via !== 'timeout' && h.via !== 'closed' ? `<br><i>"${esc(h.message)}"</i>` : ''}</li>`;
      }).join('') || '<li class="empty">Nothing yet today.</li>';
  } catch { /* bridge down: keep the old list */ }
}

async function showCard(r: PagerRequest) {
  current = r;
  mode = 'card';
  diffPage = 0;
  shownAt = Date.now();
  mirror(r);
  const s = cardScreen(r, secsLeft(r));
  await render(s.head, s.body, s.foot);
  $status.textContent = `pending ${r.id} (${r.risk})`;
  log(`card ${r.id}: ${r.kind} ${r.tool} ${r.summary}`);
}

const secsLeft = (r: PagerRequest) => Math.max(0, Math.ceil((r.expiresAt - Date.now()) / 1000));

// ---------- request source: mock queue or local bridge ----------
async function fetchPending(): Promise<PagerRequest | null> {
  if (MOCK) { queued = mockQueue.length; return mockQueue[0] ?? null; }
  try {
    const res = await fetch(`${BRIDGE}/api/pending`);
    if (!res.ok) return null;
    const j = await res.json();
    queued = j.queued ?? 0;
    if (j.stats) stats = j.stats;
    return j.request ?? null;
  } catch {
    return null;
  }
}

async function stillPending(r: PagerRequest): Promise<boolean> {
  if (MOCK) return mockQueue[0]?.id === r.id;
  try {
    const j = await (await fetch(`${BRIDGE}/api/pending`)).json();
    if (j.queued !== queued) {
      queued = j.queued;
      mirror(r);
      if (current?.id === r.id && (mode === 'card' || mode === 'confirm')) void backToCard(r); // refresh the +N badge
    }
    return j.request?.id === r.id;
  } catch {
    return true; // unknown: keep the card, the countdown still ends it
  }
}

async function sendDecision(r: PagerRequest, decision: Decision, message?: string): Promise<boolean> {
  log(`decision ${r.id} -> ${decision}${message ? ` (${message})` : ''}`);
  if (MOCK) {
    mockQueue.shift();
    return true;
  }
  try {
    const res = await fetch(`${BRIDGE}/api/decide`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: r.id, decision, message, via: 'glasses' }),
    });
    return res.ok; // 404 = already decided (timeout or Telegram)
  } catch (e) {
    log(`decide failed: ${e}`); // bridge times out to DENY anyway
    return false;
  }
}

let mockN = 0;
function makeMock(): PagerRequest {
  const id = 'mock-' + Math.random().toString(36).slice(2, 7);
  const n = mockN++ % 4;
  if (n === 2) {
    return {
      id, kind: 'permission', tool: 'Edit', repo: 'demo-api', risk: 'MED', why: 'edits a file',
      summary: 'edit server.js (+3 -1)',
      detail: ["- app.get('/', (_req, res) => res.json({ ok: true }));", "+ app.get('/', (_req, res) => res.json({ ok: true }));",
        "+ app.get('/health', (_req, res) => res.json({ status: 'up' }));", '+ // health check for the load balancer',
        '+ app.use(express.json());'],
      expiresAt: Date.now() + 60_000,
    };
  }
  if (n === 3) {
    return {
      id, kind: 'done', tool: 'Claude', repo: 'demo-api', risk: 'DONE', why: 'the agent finished and is waiting',
      summary: 'Added a /health route to server.js and installed express. All 2 tests pass.',
      expiresAt: Date.now() + 45_000,
    };
  }
  if (n === 1) {
    return {
      id, kind: 'failure', tool: 'Bash', repo: 'demo-api', risk: 'FAIL', why: 'the agent hit an error',
      summary: "npm test  ->  Error: Cannot find module 'express'",
      expiresAt: Date.now() + 30_000,
    };
  }
  return {
    id, kind: 'permission', tool: 'Bash',
    summary: 'npm run db:migrate -- --env=production',
    repo: 'demo-api', risk: 'HIGH', why: 'touches production',
    expiresAt: Date.now() + 60_000,
  };
}

// ---------- decisions ----------
async function decide(decision: Decision, message?: string) {
  const r = current;
  if (!r) return;
  current = null;
  if (mode === 'listening') void bridge.audioControl(false);
  mode = 'card';
  const delivered = await sendDecision(r, decision, message);
  if (!delivered) {
    await render('AGENT PAGER', `NOT DELIVERED -> ${r.kind === 'failure' ? 'CLOSED' : 'DENIED'}\n> ${clip(r.summary, 80)}`, 'too late, decided elsewhere, or bridge down');
    window.setTimeout(() => { if (!current) void showIdle(); }, 2500);
    return;
  }
  const word = { permission: 'FIX', failure: 'HINT', done: 'NEXT TASK' }[r.kind];
  const title = message
    ? `${word} SENT\n"${clip(message, 70)}"`
    : r.kind === 'failure' ? 'DISMISSED' : r.kind === 'done' ? 'CLOSED' : decision === 'allow' ? 'APPROVED' : 'DENIED';
  const foot = message ? (r.kind === 'done' ? 'Claude is on it' : 'agent will retry with it')
    : r.kind === 'failure' ? 'agent carries on' : r.kind === 'done' ? 'Claude stops here' : decision === 'allow' ? 'sent to agent' : 'agent told to stop';
  await render('AGENT PAGER', `${title}\n> ${clip(r.summary, 80)}`, foot);
  void refreshHistory();
  window.setTimeout(() => { if (!current) void showIdle(); }, 2500);
}

// ---------- spoken / picked fix ----------
function pcmBytes(p: unknown): Uint8Array {
  if (p instanceof Uint8Array) return p;
  if (Array.isArray(p)) return Uint8Array.from(p as number[]);
  if (typeof p === 'string') return Uint8Array.from(atob(p), (c) => c.charCodeAt(0));
  return new Uint8Array();
}

async function renderFix() {
  if (!current) return;
  const s = fixScreen(current);
  await render(s.head, s.body, s.foot);
}

async function startFix() {
  const r = current!;
  fixOptions = [...PRESETS[r.kind]];
  fixIdx = 0;
  heardNote = '';
  if (sttOn && !MOCK) {
    mode = 'listening';
    rec = [];
    recBytes = 0;
    const ok = await bridge.audioControl(true, AudioInputSource.Glasses);
    log(`mic on -> ${ok}`);
    if (ok) {
      await render(fixHead(r), 'Speak your fix now.\n\n(Release to stop. Presets come after.)', footer(r, secsLeft(r)));
      return;
    }
  }
  mode = 'fix';
  await renderFix();
}

async function stopListening() {
  const r = current;
  if (!r || mode !== 'listening') return;
  await bridge.audioControl(false);
  mode = 'fix';
  heardNote = 'Transcribing...';
  await renderFix();
  const pcm = new Uint8Array(recBytes);
  let off = 0;
  for (const c of rec) { pcm.set(c, off); off += c.length; }
  rec = [];
  try {
    const res = await fetch(`${BRIDGE}/api/transcribe`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: pcm });
    const j = await res.json();
    if (current?.id !== r.id) return; // decided elsewhere meanwhile
    if (res.ok && j.text) {
      fixOptions = [j.text, ...PRESETS[r.kind]];
      fixIdx = 0;
      heardNote = 'HEARD:';
      log(`heard: ${j.text}`);
    } else {
      heardNote = `Did not catch that (${clip(String(j.error ?? res.status), 30)}). Presets:`;
    }
  } catch (e) {
    heardNote = 'Speech-to-text unreachable. Presets:';
    log(`transcribe failed: ${e}`);
  }
  if (current?.id === r.id && mode === 'fix') await renderFix();
}

// The protobuf default value (CLICK_EVENT = 0) can arrive with eventType omitted,
// so an event object with no type is treated as a click.
function eventTypeOf(e: EvenHubEvent): OsEventTypeList | undefined {
  const ev = e.textEvent ?? e.listEvent ?? e.sysEvent;
  if (!ev) return undefined;
  const t = OsEventTypeList.fromJson((ev as { eventType?: unknown }).eventType);
  return t ?? OsEventTypeList.CLICK_EVENT;
}

function onInput(e: EvenHubEvent) {
  if (e.audioEvent) {
    if (mode === 'listening' && recBytes < MAX_REC_BYTES) {
      const b = pcmBytes(e.audioEvent.audioPcm);
      rec.push(b);
      recBytes += b.length;
    }
    return;
  }
  const t = eventTypeOf(e);
  if (t === undefined) return;
  if (t === OsEventTypeList.IMU_DATA_REPORT) return;
  log(`input ${OsEventTypeList[t]} src=${e.sysEvent?.eventSource ?? '-'} mode=${mode}`);
  const r = current;
  if (!r) return;
  if (Date.now() - shownAt < ARM_MS) { log('ignored: card not armed yet'); return; }

  if (mode === 'listening') {
    if (t === OsEventTypeList.LONG_PRESS_RELEASE_EVENT || t === OsEventTypeList.CLICK_EVENT) void stopListening();
    return;
  }

  if (mode === 'fix') {
    if (t === OsEventTypeList.SCROLL_TOP_EVENT || t === OsEventTypeList.SCROLL_BOTTOM_EVENT) {
      const n = fixOptions.length;
      fixIdx = (fixIdx + (t === OsEventTypeList.SCROLL_BOTTOM_EVENT ? 1 : n - 1)) % n;
      void renderFix();
    } else if (t === OsEventTypeList.CLICK_EVENT) {
      // Same double-tap guard: a 2xTAP right after means "back", not "send".
      window.clearTimeout(clickTimer);
      clickTimer = window.setTimeout(() => {
        const fix = fixOptions[fixIdx];
        if (fix && current?.id === r.id) void decide(r.kind === 'permission' ? 'deny' : 'allow', fix);
      }, CLICK_WAIT_MS);
    } else if (t === OsEventTypeList.DOUBLE_CLICK_EVENT) {
      window.clearTimeout(clickTimer);
      void backToCard(r);
    } else if (t === OsEventTypeList.LONG_PRESS_EVENT) {
      void startFix(); // hold again to re-record
    }
    return;
  }

  if (mode === 'confirm') {
    if (t === OsEventTypeList.CLICK_EVENT) {
      window.clearTimeout(clickTimer);
      clickTimer = window.setTimeout(() => { if (mode === 'confirm' && current?.id === r.id) void decide('allow'); }, CLICK_WAIT_MS);
    } else if (t === OsEventTypeList.DOUBLE_CLICK_EVENT) {
      window.clearTimeout(clickTimer);
      void backToCard(r);
    }
    return;
  }

  if (t === OsEventTypeList.SCROLL_TOP_EVENT || t === OsEventTypeList.SCROLL_BOTTOM_EVENT) {
    const pages = diffPages(r);
    if (pages > 1) {
      diffPage = (diffPage + (t === OsEventTypeList.SCROLL_BOTTOM_EVENT ? 1 : pages - 1)) % pages;
      void backToCard(r);
    }
    return;
  }

  if (t === OsEventTypeList.CLICK_EVENT) {
    // Wait briefly: if a double tap follows, it wins and nothing is approved.
    window.clearTimeout(clickTimer);
    clickTimer = window.setTimeout(() => {
      if (current?.id !== r.id) return;
      if (r.kind === 'permission' && r.risk === 'HIGH') {
        // HIGH risk needs a second, deliberate tap.
        mode = 'confirm';
        confirmUntil = Date.now() + CONFIRM_MS;
        void backToCard(r);
      } else void decide('allow');
    }, CLICK_WAIT_MS);
  } else if (t === OsEventTypeList.DOUBLE_CLICK_EVENT) {
    window.clearTimeout(clickTimer);
    // On a failure or done notice there is nothing to deny: 2xTAP also just closes it.
    void decide(r.kind === 'permission' ? 'deny' : 'allow');
  } else if (t === OsEventTypeList.LONG_PRESS_EVENT) {
    window.clearTimeout(clickTimer);
    void startFix();
  }
}

async function backToCard(r: PagerRequest) {
  if (mode !== 'confirm') mode = 'card';
  const s = cardScreen(r, secsLeft(r));
  await render(s.head, s.body, s.foot);
}

// ---------- main loop ----------
let ticks = 0;
async function tick() {
  if (current && mode === 'confirm' && Date.now() > confirmUntil) {
    mode = 'card'; // second tap never came: back to the plain card, nothing approved
    log('confirm window closed');
    await backToCard(current);
    return;
  }
  if (current) {
    const left = secsLeft(current);
    if (left <= 0) {
      const r = current;
      current = null;
      if (mode === 'listening') void bridge.audioControl(false);
      mode = 'card';
      log(`timeout ${r.id} -> ${r.kind !== 'permission' ? 'closed' : 'DENY (fail closed)'}`);
      if (MOCK) mockQueue.shift();
      if (r.kind === 'done') await render('AGENT PAGER', `NO NEXT TASK -> Claude stops\n> ${clip(r.summary, 80)}`, 'notice closed');
      else if (r.kind === 'failure') await render('AGENT PAGER', `NO HINT -> agent carries on\n> ${clip(r.summary, 80)}`, 'notice closed');
      else await render('AGENT PAGER', `TIMED OUT -> DENIED\n> ${clip(r.summary, 80)}`, 'no answer = no');
      window.setTimeout(() => { if (!current) void showIdle(); }, 2500);
      return;
    }
    // Every 3 s, check the card was not already answered in Telegram.
    if (++ticks % 3 === 0 && mode !== 'listening' && !(await stillPending(current))) {
      const r = current;
      current = null;
      mode = 'card';
      log(`answered elsewhere: ${r.id}`);
      await render('AGENT PAGER', `ANSWERED IN TELEGRAM\n> ${clip(r.summary, 80)}`, 'nothing to do here');
      window.setTimeout(() => { if (!current) void showIdle(); }, 2500);
      return;
    }
    if (!current) return;
    await bridge.textContainerUpgrade(new TextContainerUpgrade({ containerID: C_FOOT.id, containerName: C_FOOT.name, content: footer(current, left) }));
    return;
  }
  const next = await fetchPending();
  if (next) { await showCard(next); return; }
  if (++ticks % 5 === 0) { await refreshHistory(); mirror(null); }
}

async function main() {
  bridge = await waitForEvenAppBridge();
  log(`bridge ready (mock=${MOCK})`);
  bridge.onEvenHubEvent(onInput);
  await showIdle();
  if (!MOCK) {
    try {
      const c = await (await fetch(`${BRIDGE}/api/config`)).json();
      sttOn = Boolean(c.stt);
      log(`bridge config: stt=${c.stt} telegram=${c.telegram}`);
    } catch { log('bridge config unavailable (presets only)'); }
  }
  document.getElementById('mock')!.addEventListener('click', () => {
    mockQueue.push(makeMock());
    log('mock request queued');
  });
  if (MOCK && params.get('autoqueue') !== '0') {
    window.setTimeout(() => { mockQueue.push(makeMock()); log('mock request queued (auto)'); }, 1500);
  }
  let busy = false;
  window.setInterval(async () => {
    if (busy) return;
    busy = true;
    try { await tick(); } finally { busy = false; }
  }, 1000);
}

main().catch((e) => {
  $status.textContent = 'error: ' + e;
  console.error(e);
});
