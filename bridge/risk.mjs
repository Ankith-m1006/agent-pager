// Tiny, explainable risk label for the glasses card. It only labels; it never decides.
const HIGH = [
  [/\b(prod|production)\b/i, 'touches production'],
  [/\brm\s+-[a-z]*r[a-z]*f|\brm\s+-[a-z]*f[a-z]*r/i, 'recursive delete'],
  [/\bgit\s+push\b.*(--force|-f)\b/i, 'force push'],
  [/\b(drop|truncate)\s+(table|database)\b/i, 'drops data'],
  [/\bcurl\b.*\|\s*(sh|bash)\b/i, 'pipes the internet into a shell'],
  [/\b(secret|token|password|\.env)\b/i, 'touches secrets'],
  [/\bnpm\s+publish\b|\bdocker\s+push\b/i, 'publishes a package'],
];
const MED = [
  [/\bgit\s+(push|reset|rebase|checkout)\b/i, 'changes git history or remote'],
  [/\b(npm|pnpm|yarn|pip)\s+(i|install|add)\b/i, 'installs a dependency'],
  [/\bmigrat/i, 'runs a migration'],
  [/\bcurl|wget\b/i, 'network call'],
];

export function classify(tool, input) {
  const text = [tool, input.command, input.file_path, input.url].filter(Boolean).join(' ');
  for (const [re, why] of HIGH) if (re.test(text)) return { level: 'HIGH', why };
  for (const [re, why] of MED) if (re.test(text)) return { level: 'MED', why };
  if (tool === 'Write' || tool === 'Edit' || tool === 'MultiEdit') return { level: 'MED', why: 'edits a file' };
  return { level: 'LOW', why: 'no risky pattern found' };
}

const base = (p) => String(p).split(/[\\/]/).filter(Boolean).pop() ?? String(p);
const lines = (s) => (s ? String(s).replace(/\r/g, '').split('\n') : []);

// The change itself, as short "+"/"-" lines the glasses can page through with a swipe.
export function diffLines(tool, input, max = 60) {
  const out = [];
  const push = (sign, text) => { for (const l of lines(text)) out.push(`${sign} ${l}`.slice(0, 70)); };
  if (tool === 'Edit') { push('-', input.old_string); push('+', input.new_string); }
  else if (tool === 'MultiEdit') for (const e of input.edits ?? []) { push('-', e.old_string); push('+', e.new_string); }
  else if (tool === 'Write') push('+', input.content);
  else return [];
  return out.filter((l) => l.trim() !== '+' && l.trim() !== '-').slice(0, max);
}

export function summarize(tool, input, error) {
  if (error) return `${(input.command ?? tool)}  ->  ${String(error).split('\n').find((l) => l.trim()) ?? 'failed'}`.slice(0, 160);
  if (input.command) return String(input.command).replace(/\s+/g, ' ').slice(0, 160);
  if (input.file_path) {
    const d = diffLines(tool, input, 10_000);
    const add = d.filter((l) => l.startsWith('+')).length;
    const del = d.filter((l) => l.startsWith('-')).length;
    const verb = tool === 'Write' ? 'write' : 'edit';
    return `${verb} ${base(input.file_path)} (+${add}${del ? ` -${del}` : ''})`.slice(0, 160);
  }
  if (input.url) return `fetch ${input.url}`.slice(0, 160);
  return tool;
}
