import { getEnglishVoices, getSpokenText } from "@/lib/speech";
import { useAtom } from "jotai";
import { atomWithStorage } from "jotai/utils";
import { useCallback, useEffect, useMemo, useState } from "react";

// Empty to use the most natural voice available
const voiceNameAtom = atomWithStorage("explanationVoice", "");

interface UseTTSResult {
  isSupported: boolean;
  isPlaying: boolean;
  /** Starting with the one used by default */
  voices: SpeechSynthesisVoice[];
  voiceName: string;
  selectVoice: (voiceName: string) => void;
  speak: () => void;
  stop: () => void;
}

export const useTTS = (text: string | undefined): UseTTSResult => {
  const [isSupported, setIsSupported] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [allVoices, setAllVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceName, setVoiceName] = useAtom(voiceNameAtom);

  const voices = useMemo(() => getEnglishVoices(allVoices), [allVoices]);

  useEffect(() => {
    if (!("speechSynthesis" in window)) return;
    setIsSupported(true);

    const updateVoices = () => {
      setAllVoices(window.speechSynthesis.getVoices());
    };
    updateVoices();
    window.speechSynthesis.onvoiceschanged = updateVoices;
  }, []);

  const stop = useCallback(() => {
    if (!isSupported) return;
    window.speechSynthesis.cancel();
    setIsPlaying(false);
  }, [isSupported]);

  useEffect(() => {
    stop();
  }, [text, stop]);

  const speakWith = useCallback(
    (name: string) => {
      if (!isSupported || !text) return;

      stop();

      const speech = new SpeechSynthesisUtterance(getSpokenText(text));
      const voice = voices.find((voice) => voice.name === name) ?? voices[0];
      if (voice) speech.voice = voice;
      speech.lang = voice?.lang ?? "en-US";

      speech.onstart = () => setIsPlaying(true);
      speech.onend = () => setIsPlaying(false);
      speech.onerror = () => setIsPlaying(false);

      window.speechSynthesis.speak(speech);
    },
    [isSupported, text, stop, voices]
  );

  const speak = useCallback(() => speakWith(voiceName), [speakWith, voiceName]);

  const selectVoice = useCallback(
    (name: string) => {
      setVoiceName(name);
      speakWith(name);
    },
    [setVoiceName, speakWith]
  );

  return {
    isSupported,
    isPlaying,
    voices,
    voiceName,
    selectVoice,
    speak,
    stop,
  };
};
