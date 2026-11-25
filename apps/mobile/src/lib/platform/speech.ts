import * as Speech from 'expo-speech';

/** iPhone: spoken cues that duck other audio (music, podcasts). */
export function speak(text: string): void {
  Speech.stop();
  Speech.speak(text, { language: 'en-US', rate: 1.0 });
}

export function stopSpeaking(): void {
  Speech.stop();
}

/** Nothing to unlock on iPhone. */
export function primeSpeech(): void {}
