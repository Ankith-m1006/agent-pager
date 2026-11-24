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
  if (tool === 'Write' || tool === 'Edit') return { level: 'MED', why: 'edits a file' };
  return { level: 'LOW', why: 'no risky pattern found' };
}

export function summarize(tool, input, error) {
  if (error) return `${(input.command ?? tool)}  ->  ${String(error).split('\n')[0]}`.slice(0, 160);
  if (input.command) return String(input.command).replace(/\s+/g, ' ').slice(0, 160);
  if (input.file_path) return `${tool === 'Write' ? 'write' : 'edit'} ${input.file_path}`.slice(0, 160);
  if (input.url) return `fetch ${input.url}`.slice(0, 160);
  return tool;
}
