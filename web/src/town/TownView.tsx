import { useEffect, useRef, useState, type RefObject } from 'react';
import type { TownRow } from './layout.ts';
import type { Town } from './Town.ts';

interface Props { town: RefObject<Town | null>; rows: TownRow[]; selected: string | null; line: string; entered: boolean; onPick: (id: string) => void; onFilm: (on: boolean) => void }

/** Loads the 3D town after the page, so the desk can be used straight away. Without WebGL a plain sky stays. */
export function TownView({ town, rows, selected, line, entered, onPick, onFilm }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [caption, setCaption] = useState('');

  useEffect(() => {
    let live = true;
    import('./Town.ts').then(async (m) => {
      await document.fonts.load('800 20px "Figtree Variable"').catch(() => {});
      if (!live || !box.current) return;
      const t = new m.Town(box.current);
      t.onCaption = setCaption; town.current = t; setReady(true);
    }).catch((e: unknown) => console.warn('The 3D town could not start:', e));
    return () => { live = false; town.current?.dispose(); town.current = null; setReady(false); };
  }, [town]);

  useEffect(() => { if (town.current) { town.current.onPick = onPick; town.current.onFilm = onFilm; } }, [ready, onPick, onFilm, town]);
  useEffect(() => { if (ready && entered) town.current?.enter(); }, [ready, entered, town]);
  useEffect(() => { town.current?.setRows(rows); }, [ready, rows, town]);
  useEffect(() => { town.current?.setSelected(selected); }, [ready, selected, town]);
  useEffect(() => { town.current?.setLine(line); }, [ready, line, town]);

  // The panels float over the town, so the camera centres on the part that is still visible.
  useEffect(() => {
    const measure = () => {
      const el = box.current;
      if (!el) return;
      const full = el.clientHeight > innerHeight * 0.9 && innerWidth > 800;
      const rect = (q: string) => (full ? document.querySelector(q)?.getBoundingClientRect() : undefined);
      const left = rect('.list'), right = rect('.conv'), top = rect('.strip');
      town.current?.setInsets({ left: left ? left.right : 0, right: right ? innerWidth - right.left : 0, top: top ? top.bottom : innerWidth <= 800 && entered ? 90 : 0, bottom: 0 });
    };
    measure();
    const t = setTimeout(measure, 450); // again once the conversation has slid in
    addEventListener('resize', measure);
    return () => { clearTimeout(t); removeEventListener('resize', measure); };
  }, [ready, selected, entered, town]);

  return (
    <>
      <div className={ready ? 'town ready' : 'town'} ref={box} aria-hidden="true" />
      <p className="caption" role="status" key={caption}>{caption}</p>
    </>
  );
}
