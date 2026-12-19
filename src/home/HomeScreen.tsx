import type { Mode } from '../App';

/** The first screen: pick Stream (Discord) or Multiplayer. */
export function HomeScreen({ onPick }: { onPick: (mode: Mode) => void }) {
  return (
    <div className="home">
      <header className="home-head">
        <h1>Archived Historia</h1>
        <p>Webcam play for Grand Archive</p>
      </header>
      <div className="home-choices">
        <button type="button" className="home-choice" onClick={() => onPick('stream')}>
          <span className="home-choice-title">Stream</span>
          <span className="home-choice-tag">for Discord / OBS</span>
          <span className="home-choice-text">Your camera with click-to-identify cards, the life counter and card lookup. Capture the window in OBS.</span>
        </button>
        <button type="button" className="home-choice" onClick={() => onPick('multiplayer')}>
          <span className="home-choice-title">Multiplayer</span>
          <span className="home-choice-tag">two players, encrypted</span>
          <span className="home-choice-text">Play a friend with a room code: both cameras, voice chat, text chat and a shared life counter. Click any card on either table.</span>
        </button>
      </div>
    </div>
  );
}
