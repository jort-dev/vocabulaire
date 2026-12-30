let stop = () => {};

export const stopSpeaking = () => stop();

// The voice from the server, or else the one of the browser. Resolves when it's done.
export async function speak(text: string, language: string): Promise<void> {
  stop();
  const audio = new Audio(`/api/tts?${new URLSearchParams({ text: text.slice(0, 200), lang: language })}`);
  let stopped = false;
  const finished = await new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(true), 20_000); // in case the player hangs
    const done = (ok: boolean) => (clearTimeout(timer), resolve(ok));
    stop = () => {
      stopped = true;
      audio.pause();
      done(true);
    };
    audio.onended = () => done(true);
    audio.onerror = () => done(false);
    audio.play().catch(() => done(false));
  });
  if (!finished && !stopped) await speakInBrowser(text, language);
}

function speakInBrowser(text: string, language: string): Promise<void> {
  return new Promise((resolve) => {
    if (!('speechSynthesis' in window)) return resolve();
    const speech = new SpeechSynthesisUtterance(text);
    const voices = speechSynthesis.getVoices();
    speech.voice = voices.find((v) => v.lang === language) ?? voices.find((v) => v.lang.startsWith(language.slice(0, 2))) ?? null;
    speech.lang = speech.voice?.lang ?? language;
    speech.rate = 0.95;
    speech.onend = speech.onerror = () => resolve();
    setTimeout(resolve, 10_000);
    stop = () => {
      speechSynthesis.cancel();
      resolve();
    };
    speechSynthesis.cancel();
    speechSynthesis.speak(speech);
  });
}
