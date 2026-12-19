import { CardSearch } from './CardSearch';
import type { ShownCard } from './useClickScan';
import type { ChampionPick, PlayerLife } from './useLife';

interface Props {
  player: PlayerLife;
  searchChampions: (query: string) => ShownCard[];
  onPick: (champion: ChampionPick | null) => void;
  onClose: () => void;
}

/** Turn a champion card into what the life counter keeps. Null if the card has no life value. */
export function championFromCard(card: ShownCard): ChampionPick | null {
  const life = card.meta?.li;
  if (life == null || !card.meta?.ty.includes('CHAMPION')) return null;
  return { key: card.key, name: card.entry.n, img: card.entry.img, level: card.meta?.lv ?? null, life };
}

/** Choose a player's champion; its life becomes their life total. */
export function ChampionPicker({ player, searchChampions, onPick, onClose }: Props) {
  return (
    <div className="champion-picker" onClick={(e) => e.stopPropagation()}>
      <div className="settings-head">
        <strong>{player.name}'s champion</strong>
        <button type="button" onClick={onClose} aria-label="Close">×</button>
      </div>
      {player.champion && (
        <div className="champion-current">
          Now: <strong>{player.champion.name}</strong> · {player.champion.life} life
          <button type="button" onClick={() => onPick(null)}>Clear</button>
        </div>
      )}
      <CardSearch
        search={searchChampions}
        placeholder="Champion name…"
        hint="Type a champion's name."
        onClose={onClose}
        onPick={(card) => {
          const champ = championFromCard(card);
          if (champ) onPick(champ);
        }}
      />
      <p className="hint">Life comes from the champion's card. Damage is kept, so you can switch champion when you level up.</p>
    </div>
  );
}
