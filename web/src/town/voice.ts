import type { SceneName } from './script.ts';

const FILES = import.meta.glob<string>('./voice/*.mp3', { eager: true, query: '?url', import: 'default' });

/** Plays the recorded tour voice. */
export class Voice {
  /** 'off' means nothing is playing, so the tour uses its own timing. */
  state: 'off' | 'busy' | 'done' = 'off';
  on = true;
  private now: HTMLAudioElement | null = null;
  private readonly clips = new Map<SceneName, HTMLAudioElement>();

  /** Fetches the clips when a tour starts, so nobody else pays for them. */
  load(names: SceneName[]) {
    for (const name of names) {
      const url = FILES[`./voice/${name}.mp3`];
      if (!url || this.clips.has(name)) continue;
      const a = new Audio(url); a.preload = 'auto'; this.clips.set(name, a);
    }
  }
  say(name: SceneName) {
    this.stop();
    const a = this.clips.get(name);
    if (!this.on || !a) return;
    const fail = () => { if (this.now === a) this.stop(); };
    a.currentTime = 0; a.onended = () => { if (this.now === a) this.state = 'done'; }; a.onerror = fail;
    this.now = a; this.state = 'busy'; a.play().catch(fail);
  }
  stop() { this.now?.pause(); this.now = null; this.state = 'off'; }
}
