import { Fragment, useEffect, useRef, useState } from 'react';
import { tokenize, type Keyword } from '../data/keywords';

/** Card text writes stat icons as words glued to numbers ("+1POWER"): space them out. */
const tidy = (text: string) => text.replace(/(\d)(POWER|LIFE)\b/g, '$1 $2');

interface Open {
  keyword: Keyword;
  /** Where to show the definition (viewport px). */
  top: number;
  left: number;
  width: number;
}

/** Rules text with each keyword a button that shows its definition. */
export function RulesText({ text }: { text: string }) {
  const [open, setOpen] = useState<Open | null>(null);
  const root = useRef<HTMLDivElement>(null);

  // Close on a click elsewhere or Escape; a new card closes it too.
  useEffect(() => setOpen(null), [text]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!(e.target as Element).closest?.('.keyword, .keyword-pop')) setOpen(null);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(null);
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const toggle = (keyword: Keyword, el: HTMLElement) => {
    if (open?.keyword === keyword) return setOpen(null);
    const b = el.getBoundingClientRect();
    const area = root.current!.getBoundingClientRect();
    setOpen({ keyword, top: b.bottom + 8, left: area.left, width: area.width });
  };

  return (
    <div className="rules" ref={root}>
      {tidy(text)
        .split(/\n{2,}/)
        .map((para, i) => (
          <p key={i}>
            {tokenize(para).map((t, j) =>
              t.kind === 'text' ? (
                <Fragment key={j}>{t.text}</Fragment>
              ) : (
                <button key={j} type="button" className={`keyword${open?.keyword === t.keyword ? ' active' : ''}`} onClick={(e) => toggle(t.keyword, e.currentTarget)}>
                  {t.text}
                </button>
              ),
            )}
          </p>
        ))}
      {open && <KeywordPopover {...open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function KeywordPopover({ keyword, top, left, width, onClose }: Open & { onClose: () => void }) {
  const pop = useRef<HTMLDivElement>(null);
  const [y, setY] = useState(top);
  // Keep it on screen: if it would run off the bottom, show it above the keyword instead.
  useEffect(() => {
    const h = pop.current?.offsetHeight ?? 0;
    setY(top + h > window.innerHeight - 8 ? Math.max(8, window.innerHeight - h - 8) : top);
  }, [top]);
  return (
    <div className="keyword-pop" ref={pop} style={{ top: y, left, width }} role="dialog" onClick={onClose}>
      <div className="keyword-term">{keyword.term}</div>
      <div className="keyword-text">{keyword.text}</div>
    </div>
  );
}
