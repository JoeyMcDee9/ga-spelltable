/**
 * Who a player is. For now this is a per-session profile: a display name picked before
 * creating or joining a room (remembered on this computer for convenience).
 *
 * Later, accounts plug in here: an account would fill `accountId` and `avatarUrl` and keep the
 * name on a server. Everything else in the app only sees PlayerProfile.
 */
export interface PlayerProfile {
  displayName: string;
  /** Future: avatar image URL from the player's account. */
  avatarUrl?: string;
  /** Future: account id once accounts exist. */
  accountId?: string;
}

export const MAX_NAME_LENGTH = 24;
const KEY = 'archived-historia.profile';

/** Trim, collapse spaces, drop control characters, cap the length. Used for our name and the peer's. */
export function sanitizeName(raw: string, max = MAX_NAME_LENGTH): string {
  // eslint-disable-next-line no-control-regex
  return raw.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮]/g, '').replace(/\s+/g, ' ').trim().slice(0, max).trim();
}

export function loadSessionProfile(): PlayerProfile {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<PlayerProfile>;
    return { displayName: sanitizeName(saved.displayName ?? '') };
  } catch {
    return { displayName: '' };
  }
}

export function saveSessionProfile(profile: PlayerProfile): void {
  localStorage.setItem(KEY, JSON.stringify({ displayName: sanitizeName(profile.displayName) }));
}
