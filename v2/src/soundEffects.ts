// Synthesized studio completion chime using Web Audio API (zero external audio files, zero latency).

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new Ctor();
  }
  return sharedAudioCtx;
}

/**
 * Plays a warm, crisp two-note completion chime when a clip finishes downloading.
 */
export function playDownloadCompleteSound(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    const trigger = () => {
      const now = ctx.currentTime + 0.01;
      const master = ctx.createGain();
      master.gain.setValueAtTime(0.0001, now);
      master.gain.linearRampToValueAtTime(0.24, now + 0.015);
      master.gain.exponentialRampToValueAtTime(0.0001, now + 0.68);
      master.connect(ctx.destination);

      // Gentle two-note ascending fifth (E5 -> B5) with subtle harmonic shimmer
      const notes = [
        { freq: 659.25, start: 0, dur: 0.32, gain: 0.55, type: 'sine' as OscillatorType },
        { freq: 1318.51, start: 0, dur: 0.22, gain: 0.12, type: 'triangle' as OscillatorType },
        { freq: 987.77, start: 0.11, dur: 0.52, gain: 0.65, type: 'sine' as OscillatorType },
        { freq: 1975.53, start: 0.11, dur: 0.36, gain: 0.1, type: 'triangle' as OscillatorType },
      ];

      for (const note of notes) {
        const osc = ctx.createOscillator();
        const env = ctx.createGain();
        osc.type = note.type;
        osc.frequency.setValueAtTime(note.freq, now + note.start);

        env.gain.setValueAtTime(0.0001, now + note.start);
        env.gain.linearRampToValueAtTime(note.gain, now + note.start + 0.012);
        env.gain.exponentialRampToValueAtTime(0.0001, now + note.start + note.dur);

        osc.connect(env);
        env.connect(master);
        osc.start(now + note.start);
        osc.stop(now + note.start + note.dur + 0.03);
      }
    };

    if (ctx.state === 'suspended') {
      void ctx.resume().then(trigger).catch(() => {});
    } else {
      trigger();
    }
  } catch {
    // Ignore audio context restrictions gracefully
  }
}
