import type { WordPressApi, WpProfileUpdate } from "./types";

export interface Byline {
  name: string | null;
  bio: string;
}

/** Split a display name into WordPress first / last name ("Joy Mukhopadhyay" → "Joy", "Mukhopadhyay"). */
export function splitName(name: string): { first: string; last: string } {
  const parts = name.trim().split(/\s+/);
  return { first: parts[0] ?? "", last: parts.slice(1).join(" ") };
}

/**
 * Make the WordPress account EditorialOS publishes through show the byline.
 * WordPress shows an account's display name on every post it authored, so this
 * changes the author on old and new articles alike. The bio is only written
 * when one is set, so an empty field never wipes a bio written in WordPress.
 * Returns what changed, or null when no byline is set or nothing differs.
 */
export async function syncByline(wp: WordPressApi, byline: Byline): Promise<{ from: string; to: string; bio: boolean } | null> {
  const name = byline.name?.trim();
  if (!name) return null;
  const bio = byline.bio.trim();
  const me = await wp.me();
  const nameChanged = me.name !== name;
  const bioChanged = Boolean(bio) && (me.description ?? "").trim() !== bio;
  if (!nameChanged && !bioChanged) return null;
  const { first, last } = splitName(name);
  const fields: WpProfileUpdate = { name, first_name: first, last_name: last, nickname: name, ...(bio ? { description: bio } : {}) };
  await wp.updateMe(fields);
  return { from: me.name, to: name, bio: bioChanged };
}
