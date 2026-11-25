
const PREFERRED_VOICE = "Google UK English Male";

export type EscanorVoiceSettings = {
  pitch?: number;
  rate?: number;
};

let pendingVoiceChangeHandler: (() => void) | null = null;

function getPreferredVoice(): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis.getVoices();

  return (
    voices.find((voice) => voice.name === PREFERRED_VOICE) ??
    voices.find((voice) => voice.name === "Microsoft David") ??
    voices.find(
      (voice) =>
        voice.lang === "en-GB" && voice.name.toLowerCase().includes("male"),
    ) ??
    voices.find((voice) => voice.lang.startsWith("en")) ??
    null
  );
}

export function speakEscanor(
  text: string,
  settings: EscanorVoiceSettings = {},
): boolean {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return false;
  }

  const cleanText = text.trim();
  if (!cleanText) return false;

  const synthesis = window.speechSynthesis;

  synthesis.cancel();

  if (pendingVoiceChangeHandler) {
    synthesis.removeEventListener("voiceschanged", pendingVoiceChangeHandler);
    pendingVoiceChangeHandler = null;
  }

  const speak = () => {
    const utterance = new SpeechSynthesisUtterance(cleanText);
    const voice = getPreferredVoice();

    utterance.voice = voice;
    utterance.lang = voice?.lang ?? "en-GB";
    utterance.rate = settings.rate ?? 0.85;
    utterance.pitch = settings.pitch ?? 0.8;
    utterance.volume = 1;

    synthesis.speak(utterance);
  };

  if (synthesis.getVoices().length > 0) {
    speak();
  } else {
    pendingVoiceChangeHandler = () => {
      pendingVoiceChangeHandler = null;
      speak();
    };

    synthesis.addEventListener(
      "voiceschanged",
      pendingVoiceChangeHandler,
      { once: true },
    );

    synthesis.getVoices();
  }

  return true;
}

export function stopEscanorSpeech(): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return;
  }

  const synthesis = window.speechSynthesis;
  synthesis.cancel();

  if (pendingVoiceChangeHandler) {
    synthesis.removeEventListener("voiceschanged", pendingVoiceChangeHandler);
    pendingVoiceChangeHandler = null;
  }
}
