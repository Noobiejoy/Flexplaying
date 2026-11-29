import { describe, expect, it } from "vitest";
import { MAX_NEW_TAGS, MAX_TAGS, chooseTags, isGenericTag, tagCandidates } from "@/lib/editorial/tags";
import { splitName, syncByline } from "@/lib/wordpress/byline";
import { MockWordPress } from "@/lib/wordpress/mock";
import { articleJson, harness, newRun, runToEnd } from "./helpers/fixtures";
import { mockText } from "@/lib/ai/mock";

const ctx = { category: "anime" as const, entities: ["Frieren", "Madhouse", "Crunchyroll"], headline: "Frieren Season 3 Confirmed With 2027 Premiere Window" };

describe("tag rules", () => {
  it("drops the category, generic labels and duplicates, and marks the story's subjects", () => {
    expect(isGenericTag("Anime", "anime")).toBe(true);
    expect(isGenericTag("Anime News", "anime")).toBe(true);
    expect(isGenericTag("Gaming", "anime")).toBe(true);
    expect(isGenericTag("Release Date", "anime")).toBe(true);
    expect(isGenericTag("Frieren", "anime")).toBe(false);
    const c = tagCandidates(["Frieren", "Anime", "frieren", "Winter 2027 Anime", "Anime News", "Madhouse"], ctx);
    expect(c).toEqual([
      { name: "Frieren", subject: true },
      { name: "Winter 2027 Anime", subject: false },
      { name: "Madhouse", subject: true },
    ]);
  });

  it("reuses existing tags, creates at most one new tag and only for a subject", async () => {
    const existing = new Map([["crunchyroll", "T-crunchyroll"], ["winter 2027 anime", "T-winter"]]);
    const made: string[] = [];
    const lookup = async (n: string) => existing.get(n.toLowerCase()) ?? null;
    const create = async (n: string) => (made.push(n), `NEW-${n}`);
    const r = await chooseTags(tagCandidates(["Frieren", "Crunchyroll", "Madhouse", "Winter 2027 Anime", "Cozy Fantasy"], ctx), lookup, create);
    expect(r.tags).toEqual(["T-crunchyroll", "T-winter", "NEW-Frieren"]);
    expect(made).toEqual(["Frieren"]);
    expect(r.dropped).toEqual(["Madhouse", "Cozy Fantasy"]);
    expect(MAX_NEW_TAGS).toBe(1);
  });

  it("never uses more than the tag limit", async () => {
    const r = await chooseTags(["A1", "A2", "A3", "A4", "A5", "A6"].map((name) => ({ name, subject: true })), async (n) => n, async (n) => n);
    expect(r.tags).toHaveLength(MAX_TAGS);
    expect(r.dropped).toEqual(["A5", "A6"]);
  });
});

describe("byline", () => {
  it("splits a name into first and last", () => {
    expect(splitName("Joy Mukhopadhyay")).toEqual({ first: "Joy", last: "Mukhopadhyay" });
    expect(splitName("  Mary Ann  Smith ")).toEqual({ first: "Mary", last: "Ann Smith" });
    expect(splitName("Joy")).toEqual({ first: "Joy", last: "" });
  });

  it("renames the WordPress account once, and never wipes a bio with an empty one", async () => {
    const wp = new MockWordPress();
    wp.profile.description = "Bio written in WordPress";
    expect(await syncByline(wp, { name: null, bio: "" })).toBeNull();
    expect(await syncByline(wp, { name: "Joy Mukhopadhyay", bio: "" })).toEqual({ from: "editor", to: "Joy Mukhopadhyay", bio: false });
    expect(wp.profile).toMatchObject({ name: "Joy Mukhopadhyay", first_name: "Joy", last_name: "Mukhopadhyay", nickname: "Joy Mukhopadhyay", description: "Bio written in WordPress" });
    expect(await syncByline(wp, { name: "Joy Mukhopadhyay", bio: "" })).toBeNull(); // already applied
    expect(await syncByline(wp, { name: "Joy Mukhopadhyay", bio: "Editor of Flexplaying." })).toMatchObject({ bio: true });
    expect(wp.profile.description).toBe("Editor of Flexplaying.");
    expect(wp.profileUpdates).toBe(2);
  });
});

describe("publishing with a byline and tag rules", () => {
  it("publishes under the byline and reuses existing tags", async () => {
    let writerPrompt = "";
    const h = await harness({
      settings: { byline_name: "Joy Mukhopadhyay" },
      complete: (name, prompt) => {
        if (name === "article") {
          writerPrompt ||= prompt;
          return mockText(articleJson());
        }
        if (name === "review") return mockText(JSON.stringify({ scores: { accuracy: 0.92, headline_accuracy: 0.95, clarity: 0.9, grammar: 0.95, originality: 0.8, usefulness: 0.85 }, unsupported_statements: [], invented_quotes: [], issues: [] }));
        return mockText(JSON.stringify({ verdict: "unrelated", confidence: 0.9, reason: "different" }));
      },
    });
    // The site already uses "Crunchyroll" on two unrelated posts.
    const tag = { id: 9001, name: "Crunchyroll", slug: "crunchyroll" };
    h.wp.tags.push(tag);
    for (const title of ["Ninja Kamui streaming schedule", "Dandadan dub cast revealed"]) {
      h.wp.seedPost({ title, dateGmt: "2025-01-01T00:00:00Z" });
      h.wp.posts.at(-1)!.tags.push(tag.id);
    }

    const run = await newRun(h, "draft_only");
    const final = await runToEnd(h, run.id);
    expect(final.status).toBe("drafted");

    // The writer was shown the existing tags.
    expect(writerPrompt).toContain("EXISTING SITE TAGS: Crunchyroll");
    // Article tags were Frieren, Madhouse, Crunchyroll, Anime: Crunchyroll reused, one new subject tag, "Anime" dropped.
    const post = h.wp.posts.find((p) => p.status === "draft")!;
    const names = post.tags.map((id) => h.wp.tags.find((t) => t.id === id)!.name);
    expect(names).toEqual(["Crunchyroll", "Frieren"]);
    expect(h.wp.tags.map((t) => t.name).sort()).toEqual(["Crunchyroll", "Frieren"]);
    // The account now shows the byline, and the article's schema names a person.
    expect(h.wp.profile.name).toBe("Joy Mukhopadhyay");
    expect(h.store.articles[0]!.json_ld).toMatchObject({ author: [{ "@type": "Person", name: "Joy Mukhopadhyay" }] });
  });

  it("leaves the WordPress account alone when no byline is set", async () => {
    const h = await harness();
    const final = await runToEnd(h, (await newRun(h, "draft_only")).id);
    expect(final.status).toBe("drafted");
    expect(h.wp.profileUpdates).toBe(0);
    expect(h.store.articles[0]!.json_ld).toMatchObject({ author: [{ "@type": "Organization" }] });
  });
});
