/**
 * Web: speechSynthesis. iOS Safari only allows speech after a user gesture,
 * so `primeSpeech` is called from the Start button with a silent utterance.
 */
function synth(): SpeechSynthesis | null {
  return typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
}

function voice(): SpeechSynthesisVoice | undefined {
  const voices = synth()?.getVoices() ?? [];
  return (
    voices.find((v) => v.lang === 'en-US' && /Samantha|Ava|Allison|Google US English/i.test(v.name)) ??
    voices.find((v) => v.lang.startsWith('en'))
  );
}

export function speak(text: string): void {
  const s = synth();
  if (!s) return;
  s.cancel();
  const u = new SpeechSynthesisUtterance(text);
  const v = voice();
  if (v) u.voice = v;
  u.lang = v?.lang ?? 'en-US';
  u.rate = 1.02;
  s.speak(u);
}

export function stopSpeaking(): void {
  synth()?.cancel();
}

export function primeSpeech(): void {
  const s = synth();
  if (!s) return;
  const u = new SpeechSynthesisUtterance(' ');
  u.volume = 0;
  s.speak(u);
}
