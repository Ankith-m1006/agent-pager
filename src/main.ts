// Agent Pager: G2 glasses side (runs in the Even App WebView / simulator).
// Shows one pending agent request as a card. TAP = approve, DOUBLE TAP = deny,
// HOLD = speak a fix (phase 2). No answer before the deadline = DENY (bridge enforces it too).
import {
  waitForEvenAppBridge,
  OsEventTypeList,
  StartUpPageCreateResult,
  TextContainerProperty,
  CreateStartUpPageContainer,
  RebuildPageContainer,
  TextContainerUpgrade,
  type EvenAppBridge,
  type EvenHubEvent,
} from '@evenrealities/even_hub_sdk';

export type Risk = 'LOW' | 'MED' | 'HIGH';
export interface PagerRequest {
  id: string;
  kind: 'permission' | 'failure';
  tool: string;      // e.g. Bash, Edit, Write
  summary: string;   // what it wants to run, already shortened
  repo: string;
  risk: Risk;
  why: string;       // one-line reason for the risk level
  expiresAt: number; // epoch ms; after this the bridge answers DENY
}
type Decision = 'allow' | 'deny';

const params = new URLSearchParams(location.search);
const MOCK = params.get('mock') === '1';
const BRIDGE = params.get('bridge') ?? 'http://localhost:8787';
const CLICK_WAIT_MS = 350; // wait this long after a tap in case it is a double tap
const ARM_MS = 800;        // a card must be on screen this long before a tap counts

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

function cardScreen(r: PagerRequest, secsLeft: number) {
  const verb = r.kind === 'failure' ? 'STEP FAILED' : 'WANTS TO RUN';
  return {
    head: `AGENT PAGER   ${clip(r.repo, 22)}   [${r.risk}]`,
    body: `${r.tool} ${verb}:\n> ${clip(r.summary, 80)}\n\nRisk ${r.risk}: ${clip(r.why, 60)}`,
    foot: footer(secsLeft),
  };
}
const footer = (s: number) => `TAP ok   2xTAP deny   HOLD speak   ${s}s`;

// ---------- state ----------
let bridge: EvenAppBridge;
let current: PagerRequest | null = null;
let shownAt = 0;
let clickTimer: number | undefined;
let pageCreated = false;
const mockQueue: PagerRequest[] = [];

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
    pageCreated = res === StartUpPageCreateResult.success;
    log(`createStartUpPageContainer -> ${res}`);
  } else {
    await bridge.rebuildPageContainer(new RebuildPageContainer(page));
  }
}

async function showIdle(note = 'All quiet. Waiting for your agent.') {
  current = null;
  await render('AGENT PAGER', note, MOCK ? 'mock mode' : `bridge ${BRIDGE.replace(/^https?:\/\//, '')}`);
  $status.textContent = 'idle';
}

async function showCard(r: PagerRequest) {
  current = r;
  shownAt = Date.now();
  const s = cardScreen(r, secsLeft(r));
  await render(s.head, s.body, s.foot);
  $status.textContent = `pending ${r.id} (${r.risk})`;
  log(`card ${r.id}: ${r.tool} ${r.summary}`);
}

const secsLeft = (r: PagerRequest) => Math.max(0, Math.ceil((r.expiresAt - Date.now()) / 1000));

// ---------- request source: mock queue or local bridge ----------
async function fetchPending(): Promise<PagerRequest | null> {
  if (MOCK) return mockQueue[0] ?? null;
  try {
    const res = await fetch(`${BRIDGE}/api/pending`);
    if (!res.ok) return null;
    const j = await res.json();
    return j.request ?? null;
  } catch {
    return null;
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
    return res.ok; // 404 = the bridge already timed it out to DENY
  } catch (e) {
    log(`decide failed: ${e}`); // bridge times out to DENY anyway
    return false;
  }
}

function makeMock(): PagerRequest {
  return {
    id: 'mock-' + Math.random().toString(36).slice(2, 7),
    kind: 'permission',
    tool: 'Bash',
    summary: 'npm run db:migrate -- --env=production',
    repo: 'demo-api',
    risk: 'HIGH',
    why: 'writes the production database',
    expiresAt: Date.now() + 60_000,
  };
}

// ---------- decisions ----------
async function decide(decision: Decision, message?: string) {
  const r = current;
  if (!r) return;
  current = null;
  const delivered = await sendDecision(r, decision, message);
  if (!delivered) {
    await render('AGENT PAGER', `NOT DELIVERED -> DENIED
> ${clip(r.summary, 80)}`, 'too late or bridge down');
    window.setTimeout(() => { if (!current) void showIdle(); }, 2500);
    return;
  }
  await render(
    'AGENT PAGER',
    decision === 'allow' ? `APPROVED\n> ${clip(r.summary, 80)}` : `DENIED\n> ${clip(r.summary, 80)}`,
    decision === 'allow' ? 'sent to agent' : 'agent told to stop',
  );
  window.setTimeout(() => { if (!current) void showIdle(); }, 2500);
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
  if (e.audioEvent) return; // mic frames: phase 2
  const t = eventTypeOf(e);
  if (t === undefined) return;
  if (t === OsEventTypeList.IMU_DATA_REPORT) return;
  log(`input ${OsEventTypeList[t]} src=${e.sysEvent?.eventSource ?? '-'}`);
  if (!current) return;
  if (Date.now() - shownAt < ARM_MS) { log('ignored: card not armed yet'); return; }

  if (t === OsEventTypeList.CLICK_EVENT) {
    // Wait briefly: if a double tap follows, it wins and nothing is approved.
    window.clearTimeout(clickTimer);
    clickTimer = window.setTimeout(() => void decide('allow'), CLICK_WAIT_MS);
  } else if (t === OsEventTypeList.DOUBLE_CLICK_EVENT) {
    window.clearTimeout(clickTimer);
    void decide('deny');
  } else if (t === OsEventTypeList.LONG_PRESS_EVENT) {
    log('hold: voice fix not wired yet (phase 2)');
  }
}

// ---------- main loop ----------
async function tick() {
  if (current) {
    const left = secsLeft(current);
    if (left <= 0) {
      const r = current;
      current = null;
      log(`timeout ${r.id} -> DENY (fail closed)`);
      if (MOCK) mockQueue.shift();
      await render('AGENT PAGER', `TIMED OUT -> DENIED\n> ${clip(r.summary, 80)}`, 'no answer = no');
      window.setTimeout(() => { if (!current) void showIdle(); }, 2500);
      return;
    }
    await bridge.textContainerUpgrade(new TextContainerUpgrade({ containerID: C_FOOT.id, containerName: C_FOOT.name, content: footer(left) }));
    return;
  }
  const next = await fetchPending();
  if (next) await showCard(next);
}

async function main() {
  bridge = await waitForEvenAppBridge();
  log(`bridge ready (mock=${MOCK})`);
  bridge.onEvenHubEvent(onInput);
  await showIdle();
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
