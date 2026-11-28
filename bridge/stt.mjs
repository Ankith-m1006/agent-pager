// Speech-to-text for the spoken fix. Runs in the bridge so no key ever reaches the glasses WebView.
// Input: raw PCM from the G2 mic (16 kHz, signed 16-bit LE, mono). Gemini (free tier) first, then OpenAI.
// No key set = STT off; the glasses fall back to preset fixes.

export function wavFromPcm(pcm, rate = 16000) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

export const sttProvider = () =>
  process.env.GEMINI_API_KEY ? 'gemini' : process.env.OPENAI_API_KEY ? 'openai' : null;

const clean = (t) => String(t ?? '').replace(/\s+/g, ' ').replace(/^["']|["']$/g, '').trim().slice(0, 200);

export async function transcribe(pcm) {
  if (pcm.length < 3200) throw new Error('too short (hold longer while speaking)');
  return transcribeFile(wavFromPcm(pcm), 'audio/wav');
}

// Any short audio file (WAV from the glasses, OGG voice note from Telegram).
export async function transcribeFile(wav, mime) {
  const p = sttProvider();
  if (p === 'gemini') {
    const model = process.env.GEMINI_STT_MODEL ?? 'gemini-2.5-flash';
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
      body: JSON.stringify({
        contents: [{ parts: [
          { text: 'Transcribe this short spoken instruction for a coding agent. Return only the words spoken, no quotes.' },
          { inline_data: { mime_type: mime, data: wav.toString('base64') } },
        ] }],
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) throw new Error(`gemini ${r.status}`);
    const j = await r.json();
    return clean(j.candidates?.[0]?.content?.parts?.map((x) => x.text ?? '').join(' '));
  }
  if (p === 'openai') {
    const fd = new FormData();
    fd.append('model', process.env.OPENAI_STT_MODEL ?? 'gpt-4o-mini-transcribe');
    fd.append('file', new Blob([wav], { type: mime }), mime === 'audio/wav' ? 'fix.wav' : 'fix.ogg');
    const r = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
      body: fd,
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) throw new Error(`openai ${r.status}`);
    return clean((await r.json()).text);
  }
  throw new Error('speech-to-text is off (no key in .env)');
}
