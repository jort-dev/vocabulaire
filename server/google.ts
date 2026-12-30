import { Problem } from './http.ts';

const IMAGE_MODEL = 'gemini-3.1-flash-lite-image';
const TTS_MODEL = 'gemini-3.1-flash-tts-preview';

async function gemini(model: string, body: object, timeout: number): Promise<{ data: string; mimeType?: string } | undefined> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Problem(503, 'GEMINI_API_KEY is not set on the server.');
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  const result: any = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error('Gemini:', response.status, result.error?.message);
    throw Object.assign(new Error(result.error?.message ?? 'Gemini failed'), { status: response.status });
  }
  if (result.promptFeedback?.blockReason) throw Object.assign(new Error('blocked'), { status: 422 });
  return result.candidates?.[0]?.content?.parts?.find((part: any) => part.inlineData)?.inlineData;
}

export async function generateImage(prompt: string): Promise<Buffer> {
  try {
    const image = await gemini(
      IMAGE_MODEL,
      { contents: [{ parts: [{ text: prompt }] }], generationConfig: { imageConfig: { aspectRatio: '1:1' } } },
      90_000,
    );
    if (image) return Buffer.from(image.data, 'base64');
  } catch (error: any) {
    if (error instanceof Problem) throw error;
    const reason =
      error.name === 'TimeoutError' ? [504, 'it took too long'] :
      error.status === 429 ? [429, 'the quota is used up'] :
      error.status === 422 ? [422, 'the content is blocked by safety guidelines'] :
      [401, 403].includes(error.status) || /api key/i.test(error.message) ? [502, 'the API key does not work'] :
      [502, 'something went wrong at Google'];
    throw new Problem(reason[0] as number, `Cannot generate an image: ${reason[1]}.`);
  }
  throw new Problem(502, 'No image was generated. Try another prompt.');
}

export interface Audio {
  data: Buffer;
  mime: string;
}

const cache = new Map<string, Audio>();

// The voice of Google Translate, or else Gemini
export async function speak(text: string, language: string): Promise<Audio> {
  const key = `${language}:${text}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const audio = (await translateVoice(text, language).catch(() => null)) ?? (await geminiVoice(text));
  if (cache.size >= 500) cache.delete(cache.keys().next().value!);
  cache.set(key, audio);
  return audio;
}

async function translateVoice(text: string, language: string): Promise<Audio | null> {
  const query = new URLSearchParams({ ie: 'UTF-8', q: text, tl: language.startsWith('zh') ? language : language.split('-')[0], client: 'tw-ob' });
  const response = await fetch(`https://translate.google.com/translate_tts?${query}`, {
    headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://translate.google.com/' },
    signal: AbortSignal.timeout(7000),
  });
  if (!response.ok || !response.headers.get('content-type')?.startsWith('audio/')) return null;
  return { data: Buffer.from(await response.arrayBuffer()), mime: 'audio/mpeg' };
}

async function geminiVoice(text: string): Promise<Audio> {
  const voice = { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } };
  const audio = await gemini(
    TTS_MODEL,
    { contents: [{ parts: [{ text }] }], generationConfig: { responseModalities: ['AUDIO'], speechConfig: voice } },
    20_000,
  ).catch(() => undefined);
  if (!audio) throw new Problem(503, 'No speech available.');
  return { data: wav(Buffer.from(audio.data, 'base64')), mime: 'audio/wav' };
}

// Gemini returns bare 16-bit mono samples at 24 kHz
function wav(samples: Buffer): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + samples.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(24000, 24);
  header.writeUInt32LE(48000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(samples.length, 40);
  return Buffer.concat([header, samples]);
}
