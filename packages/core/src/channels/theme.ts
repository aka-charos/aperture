/**
 * What a list's seeds have in common, as facts on the titles: the TMDb keywords at least half of
 * them carry. Pure.
 *
 * Library picks come from embedding nearness to the seeds' average, and the average of a varied
 * set (Die Hard, Krampus, Love Actually) sits in a generic region whose neighbours drift off the
 * theme entirely; cosine bands are too narrow to threshold (CLAUDE.md invariant). A keyword most
 * of the seeds share ("christmas") is a fact a candidate either carries or not, so the library
 * fill is kept to titles carrying one. A list whose seeds share nothing that widely gets no
 * theme and behaves as before: the failure is the permissive side.
 */

/** Seeds that must carry a keyword for it to define the theme, as a share of seeds with any keywords. */
export const THEME_SEED_SHARE = 0.5
/** Fewest seeds (with keywords) for a theme to be read at all: one seed's keywords are its own. */
export const THEME_MIN_SEEDS = 2
/** Most keywords a theme holds; the strongest (most widely shared) first. */
export const THEME_MAX_KEYWORDS = 5

/**
 * The keywords at least `THEME_SEED_SHARE` of the seeds carry, most shared first (ties by
 * name, so the result is stable). Seeds without keywords are left out of the count: they cannot
 * vote either way. Keywords compared lowercased and trimmed; returned that way.
 */
export function sharedThemeKeywords(seedKeywords: ReadonlyArray<readonly string[] | null>): string[] {
  const voters = seedKeywords
    .map((list) => new Set((list ?? []).map((k) => k.trim().toLowerCase()).filter(Boolean)))
    .filter((set) => set.size > 0)
  if (voters.length < THEME_MIN_SEEDS) return []

  const counts = new Map<string, number>()
  for (const set of voters) for (const keyword of set) counts.set(keyword, (counts.get(keyword) ?? 0) + 1)

  const needed = Math.max(THEME_MIN_SEEDS, Math.ceil(voters.length * THEME_SEED_SHARE))
  return [...counts.entries()]
    .filter(([, count]) => count >= needed)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, THEME_MAX_KEYWORDS)
    .map(([keyword]) => keyword)
}
