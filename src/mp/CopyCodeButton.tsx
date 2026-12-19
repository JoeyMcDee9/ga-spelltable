import { useEffect, useRef, useState } from 'react';

/** Copy text to the clipboard. Falls back to the old copy command if the async API is blocked. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

/** "Copy code" button that copies the room code (without spaces) and says whether it worked. */
export function CopyCodeButton({ code }: { code: string | null }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    if (!code) return;
    const ok = await copyText(code.trim());
    setState(ok ? 'copied' : 'failed');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState('idle'), 1800);
  };
  return (
    <button type="button" className={`copy-code ${state}`} onClick={() => void copy()} disabled={!code}>
      {state === 'copied' ? '✓ Copied' : state === 'failed' ? "Couldn't copy, select the code instead" : 'Copy code'}
    </button>
  );
}
