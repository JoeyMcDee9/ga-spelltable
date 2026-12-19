import { useEffect, useRef, useState, type FormEvent } from 'react';
import { nameOf, type ChatLine, type GameState } from './game/gameState';
import { DiceMenu, DieIcon } from './DiceMenu';
import { MAX_CHAT, type Role, type Roll } from './protocol';

interface Props {
  game: GameState;
  me: Role | null;
  connected: boolean;
  onSend: (text: string) => void;
  /** Dice menu; left out for spectators. */
  onRoll?: (kind: Roll['kind'], max: number, count?: number) => void;
  /** Spectators: our own name, to mark our lines. */
  myName?: string;
}

const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Text chat between the two players, with system lines (joins, turns, new game). */
export function ChatLog({ game, me, connected, onSend, onRoll, myName }: Props) {
  const who = (l: ChatLine) => (l.from === 'spectator' ? (l.name ?? 'Spectator') : l.from === 'system' ? '' : nameOf(game, l.from));
  const mine = (l: ChatLine) => (l.from === 'spectator' ? !!myName && l.name === myName && me === null : l.from === me);
  const [text, setText] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  // Follow new lines, unless the player scrolled up to read.
  useEffect(() => {
    const el = list.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [game.chat.length]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim() || !connected) return;
    onSend(text);
    setText('');
  };

  return (
    <div className="chat">
      <div
        className="chat-lines"
        ref={list}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 30;
        }}
      >
        {game.chat.length === 0 && <div className="chat-empty">Chat with your opponent here.</div>}
        {game.chat.map((l) =>
          l.from === 'system' ? (
            <div key={l.id} className="chat-line system">
              {l.text}
            </div>
          ) : l.roll ? (
            <div key={l.id} className={`chat-line roll ${l.from}`}>
              <DieIcon />
              <span className="roll-text">
                <span className="chat-name">{mine(l) ? 'You' : who(l)}</span> {l.text}
              </span>
              <span className={`roll-result${l.roll.results.length > 1 ? ' many' : ''}`}>{l.roll.results.map((n) => n.toLocaleString()).join(', ')}</span>
            </div>
          ) : (
            <div key={l.id} className={`chat-line ${mine(l) ? 'mine' : 'theirs'} ${l.from}`}>
              <span className="chat-meta">
                <span className="chat-name">{who(l)}</span>
                {l.from === 'spectator' && <span className="chat-tag">watching</span>}
                <span className="chat-time">{time(l.at)}</span>
              </span>
              <span className="chat-text">{l.text}</span>
            </div>
          ),
        )}
      </div>
      <form className="chat-form" onSubmit={submit}>
        <input
          aria-label="Chat message"
          value={text}
          maxLength={MAX_CHAT}
          placeholder={connected ? 'Message…' : 'Not connected'}
          disabled={!connected}
          onChange={(e) => setText(e.target.value)}
        />
        {onRoll && <DiceMenu disabled={!connected} onRoll={onRoll} />}
        <button type="submit" disabled={!connected || !text.trim()}>
          Send
        </button>
      </form>
    </div>
  );
}
