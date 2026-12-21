/** Reads the tour aloud with the browser's own voices, so there is no audio file, key or cost. */
const rank = (v: SpeechSynthesisVoice) =>
  (/^en.IN/.test(v.lang) ? 40 : /^en.GB/.test(v.lang) ? 20 : 10) + (/natural|online/i.test(v.name) ? 30 : /^Google/.test(v.name) ? 15 : 0) + (/female|neerja|heera|zira/i.test(v.name) ? 2 : 0);

export class Voice {
  /** 'off' means nothing is being read, so the tour uses its own timing. */
  state: 'off' | 'busy' | 'done' = 'off';
  on = true;
  private now: SpeechSynthesisUtterance | null = null; // kept, or Chrome may drop it before it ends
  private readonly synth = 'speechSynthesis' in window ? window.speechSynthesis : null;

  constructor() { this.synth?.getVoices(); } // the first call only starts loading them

  /** `online` allows voices that send the text to the browser's maker. */
  say(text: string, online: boolean) {
    this.stop();
    const voice = this.synth?.getVoices().filter((v) => /^en/.test(v.lang) && (online || v.localService)).sort((a, b) => rank(b) - rank(a))[0];
    if (!this.on || !this.synth || !voice) return;
    const u = new SpeechSynthesisUtterance(text.replace(/\b(NDR|AI)\b/g, (s) => s.split('').join(' '))); // spelled out
    let started = false;
    u.voice = voice; u.lang = voice.lang; u.rate = 0.98;
    u.onstart = () => { started = true; };
    u.onend = () => { if (this.now === u) this.state = 'done'; };
    u.onerror = () => { if (this.now === u) this.state = 'off'; };
    this.now = u; this.state = 'busy'; this.synth.speak(u);
    setTimeout(() => { if (this.now === u && !started) this.stop(); }, 3000); // no sound card, or no network
  }
  stop() { this.now = null; this.state = 'off'; this.synth?.cancel(); }
}
