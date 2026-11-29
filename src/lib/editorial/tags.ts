import { CATEGORY_LABEL, type Category } from "./categories";

/** At most this many tags per article. */
export const MAX_TAGS = 4;
/** At most this many brand-new tags per article; everything else must already exist. */
export const MAX_NEW_TAGS = 1;

const GENERIC = new Set([
  "news", "breaking news", "latest news", "update", "updates", "announcement", "announcements",
  "release date", "release", "trailer", "editorial", "business", "industry", "report",
  "anime news", "anime announcements", "anime industry", "new anime", "upcoming anime",
  "gaming news", "game news", "video games", "games", "game updates", "gaming industry",
  "esports news", "esports industry", "esports rosters", "roster", "rosters",
]);

const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** True for tags that add nothing: the category itself, or a generic label every post could carry. */
export function isGenericTag(tag: string, category: Category): boolean {
  const n = norm(tag);
  const label = norm(CATEGORY_LABEL[category]);
  return !n || n === label || n === `${label} news` || GENERIC.has(n) || Object.values(CATEGORY_LABEL).some((l) => norm(l) === n);
}

export interface TagCandidate {
  name: string;
  /** The name of something the story is about (a show, game, team, studio…), worth a new tag if none exists. */
  subject: boolean;
}

/**
 * Clean the writer's tags: drop generic ones and duplicates, and mark which
 * name the story's subject (named in its entities or headline). Order is kept.
 */
export function tagCandidates(tags: string[], ctx: { category: Category; entities: string[]; headline: string }): TagCandidate[] {
  const entities = new Set(ctx.entities.map(norm));
  const headline = ` ${norm(ctx.headline)} `;
  const seen = new Set<string>();
  const out: TagCandidate[] = [];
  for (const raw of tags) {
    const name = raw.trim().slice(0, 60);
    const n = norm(name);
    if (!n || seen.has(n) || isGenericTag(name, ctx.category)) continue;
    seen.add(n);
    out.push({ name, subject: entities.has(n) || headline.includes(` ${n} `) });
  }
  return out;
}

/**
 * Pick the tags to use: existing tags first (in the writer's order), plus at
 * most MAX_NEW_TAGS new one, only for the story's subject. `lookup` finds an
 * existing tag without creating it; `create` makes one.
 */
export async function chooseTags<T>(
  candidates: TagCandidate[],
  lookup: (name: string) => Promise<T | null>,
  create: (name: string) => Promise<T>,
): Promise<{ tags: T[]; created: string[]; dropped: string[] }> {
  const tags: T[] = [];
  const created: string[] = [];
  const dropped: string[] = [];
  const fresh: TagCandidate[] = [];
  for (const c of candidates) {
    if (tags.length >= MAX_TAGS) {
      dropped.push(c.name);
      continue;
    }
    const found = await lookup(c.name);
    if (found) tags.push(found);
    else fresh.push(c);
  }
  for (const c of fresh) {
    if (tags.length < MAX_TAGS && created.length < MAX_NEW_TAGS && c.subject) {
      tags.push(await create(c.name));
      created.push(c.name);
    } else dropped.push(c.name);
  }
  return { tags, created, dropped };
}
