# Recommendation logic: end-to-end evaluation

Date: 2026-11-20. Build measured: `d0127b35` (the deployed `:dev` image, identical to `dev` HEAD). Nothing on the live system was changed: every number below comes from read-only SQL and from Node scripts run inside the `aperture` container against the deployed `dist/`, calling only pure scoring functions and read queries. No job was run and no row was written.

This report covers the main recommender (movies and series), the reserved slots, the quality rating, the written explanations and the evidence behind them, and Discovery (missing titles for Seerr). It ends with ranked proposals and a five-point summary.

## How it was measured

- **Who.** Every viewer with access (`is_enabled`) and a current run for both media types. Viewers whose access is off still have older runs, but nobody sees those lists; they are left out of everything except the holdout test, where any viewer with enough history is useful evidence. Viewers are named by letter (viewer A, viewer B, ...): the same letter is the same person throughout this report and in the forensics entries F-201 to F-203.
- **Stored runs.** Each viewer's newest completed run, as stored: every scored candidate with its components (`similarity_score`, `normalized_similarity`, `novelty_score`, `rating_score`, `base_score`, `final_score`), the run's effective weights, the picks, their evidence rows and explanations. Movie runs are from 16 Oct and 2 Nov; series runs are from 13 Oct, which is before the unified rating (F-167) existed, so series rating scores in stored runs are on the older rating.
- **Ablation.** Each stored run re-ranked with one term removed, using the run's own stored components and weights, keeping the preference nudge as the stored difference between final and base score. This shows which titles each term is responsible for.
- **Holdout.** For every viewer with enough history (movies: 30 viewers, 12 of them with access; series: 9, 4 with access), the 20 most recent engaged titles are hidden and the centroid is rebuilt from the rest with production's engagement weights (`calculateEngagementWeight`, with "now" at the cut-off). The library is then ranked by each variant and scored with the evaluation harness's own metrics (`splitHoldout`, `scoreUser`): median percentile of the hidden titles, recall and hits in the top 25 (movies) or 12 (series), the list size viewers actually see. This measures "predicts what the viewer watched next", which rewards popular titles, so it is a guard rail and not a target (same caveat as F-057). Every difference below is also shown per viewer.
- **Explanations.** All 481 current explanations of enabled viewers (325 movie, 156 series) were checked automatically for which watched titles they name and whether those are the pick's evidence, and about 50 were read in full against the data the writer was given.

Scripts are in `reports/recommendation-evaluation-scripts/`; each says at the top what it reads.

---

## 1. Taste match

**What it does.** One taste vector per viewer and media type: the weighted mean of every title in their taste population (`played OR is_favorite`), each L2-normalised, in the mean-centred embedding space (F-036, F-037). Weights: play count, favourite ×1.5, the viewer's own rating (a disliked title weighs 0), and a 180-day recency half-life with a 0.25 floor. Clustering into up to three facets exists, and retrieval queries each cluster and merges by maximum similarity. Retrieval asks for `max_candidates` rows, which is set to the whole library (12,589 of 12,682 films; 986 of 993 shows), so retrieval is exhaustive and the score decides everything. Raw cosine is then rescaled against the run's own pool with `0.5 + 0.5·tanh(z/2)`.

**Strengths.**
- The centred space is a real improvement and the harness shows it: on the last archived evaluation of the active set (`gemini-embedding-2`, 1 Sep, 33 viewers) centred retrieval ranks a viewer's next watches at the 89th percentile (median), raw at the 84th, sort-by-rating at the 69th. Per viewer, centred beats raw for 27 of 33 and beats sort-by-rating for 30 of 33.
- Exhaustive retrieval removes the HNSW `ef_search` trap entirely for this path.
- Dislikes contribute nothing instead of pulling the centroid toward themselves (F-072), and the series side grades engagement by the library's own episode count (F-039).

**Weaknesses.**

1. **Unwatched favourites (bookmarks) weigh far more than intended in movie centroids.** Including them is deliberate and right: most viewers use the media server's favourite as a "want to watch" list, so a bookmark is real taste evidence, meant to count a little below a watch (the operator's intent: about 0.85 of a watched title). The code does not do that. Favouriting a film writes a `watch_history` row with `played = false` and `last_played_at` NULL (F-114). `calculateEngagementWeight` applies recency only `if (item.lastPlayedAt)`, so a bookmark gets no decay at all, and it also gets the ×1.5 meant for "watched and loved". It weighs 1.5 against about 1.0 for a film watched last week, 0.5 at six months and 0.25 from a year on: 3–6 times a real watch for anyone who has been watching for a while. Share of each enabled viewer's movie centroid weight that comes from undated rows (computed with production's weights; the undated rows are unplayed favourites, apart from two played films):

   | viewer | films played | undated unplayed favourites | share of centroid weight from them |
   |---|---|---|---|
   | viewer A | 19 | 23 | 85% |
   | viewer B | 245 | 180 | 77% |
   | viewer C | 107 | 47 | 66% |
   | viewer D | 308 | 110 | 47% |
   | viewer E | 301 | 60 | 47% |
   | viewer F | 47 | 10 | 43% |
   | viewer G | 40 | 10 | 44% |
   | viewer H | 82 | 12 | 40% |
   | viewer I | 192 | 38 | 39% |
   | viewer J | 1,588 | 10 | 3% |

   For viewer B, the movie taste vector is three-quarters a watchlist. The series side dates a show bookmark by `user_watching_series.added_at`, so it decays (it keeps the ×1.5). The two mirrors have drifted. Holdout effect of the proposed weighting: section 7.

   A related over-weighting: the ×1.5 goes to every watched title still flagged as a favourite. Media servers make favourites hard to tidy, so a bookmark that was watched usually stays flagged, and gets the "loved it" bonus for simply having been on the list. Of 221 watched movie favourites among enabled viewers, 40 were played recently enough (fewer than 20 other films since) that the flag may still be the bookmark.

2. **On the series side, a show favourited at show level loses its favourite signal as soon as an episode is watched.** Favouriting is done on the show (no one favourites episodes; 23 episode favourites exist on the whole instance, against 191 show favourites in `user_watching_series`). `getSeriesWatchHistory` reads only `BOOL_OR(wh.is_favorite)` over episode rows, and `getFavoritedSeriesWithoutHistory` only covers shows with no history (`NOT EXISTS`). So a show counts as a favourite while unwatched, then silently stops counting once the viewer starts it. Among enabled viewers 66 watched shows are affected, none of which carries an episode favourite: viewer J 28 of 31 show favourites, viewer D 9, viewer B 9, viewer K 6, viewer C 4. The evaluation harness's series history reads episode favourites the same way, so its series grading (completed-and-favourited) has the same blind spot.

3. **Clustering never fires, so multi-centroid retrieval is dead code on this instance.** All 34 stored profiles have exactly one cluster, including viewer J (1,579 films) and viewer L (3,498). `clustering.ts` already records why: real marginal reductions measure 0.02–0.13 against a 0.4 bar. That is a sound decision (the gate refuses false splits), but it means every broad viewer is one averaged point, and the per-cluster code paths, the max-merge and `allocateClusterCandidateLimits` carry maintenance cost without effect. Not a bug; worth knowing before anyone tunes the merge.

   **Measured 2026-11-25 (`holdout6.mjs`): the single centroid is the best of every alternative.** `maxCandidates` is about the size of each table, so retrieval already returns the whole library and a split could only change the ranking. On the 20-title holdout through the shipped blend (movies with novelty 0, F-201 weights), 29 movie viewers: one centroid mean percentile 0.922, 42 top-25 hits; forced 2 clusters 0.902 / 33 hits (9 viewers better, 15 worse); 3 clusters 0.901 / 25; max cosine to the nearest of the heaviest 150 watched titles 0.860 / 21 (4 better, 25 worse); centroid + nearest-title hybrid 0.921 / 35 (11 better, 13 worse). The seven viewers with 300+ training films, the ones the clusters are for, do no better under any variant (2 clusters: 3 better, 4 worse, 6 hits against 7). Series (10 viewers) agree: centroid 0.859 / 22 hits, 2 clusters 0.856 / 15, nearest-title 0.803 / 16. So the gate's refusal costs nothing, lowering it would make lists worse, and the K>1 paths can go: keep `user_taste_clusters` (Discovery reads its one row, F-106), remove the multi-cluster retrieval and max-merge, `allocateClusterCandidateLimits` and the K>1 branch of `clusterTasteEmbeddings`.

   **Second pass (`holdout7.mjs`), to separate the approach from its logic.** The pipeline's max-merge ignores cluster weight, and a most-recent answer key favours the recency-weighted centroid over older side tastes, so both were varied: weight-aware merges (max of z-scored similarity + β·ln weight at β 0.5 and 1; a smooth ln Σ weight·exp(z)), weight quotas on the final list (D'Hondt interleave of each cluster's own ranking), and a second answer key of 20 titles spread evenly over the whole history with every title played within three days of one removed from training. Movies, through the shipped blend:

   | | recent key: mp / hits (29 viewers) | spread key: mp / hits (20 viewers) |
   |---|---|---|
   | one centroid | **0.922 / 42** | **0.891 / 22** |
   | 2 clusters, max (today's rule) | 0.902 / 33 | 0.871 / 13 |
   | 2 clusters, smooth weighted | 0.920 / 37 | 0.888 / 16 |
   | 2 clusters, quota | 0.907 / 38 | 0.876 / 16 |
   | 3 clusters, smooth weighted | 0.919 / 30 | 0.871 / 12 |
   | 3 clusters, quota | 0.909 / 33 | 0.854 / 9 |

   Weight-aware merging fixes most of the damage the max rule does (the smooth merge nearly ties on median percentile and is better on it for more viewers than worse, 14 / 9 and 12 / 4 at three clusters), but every variant puts fewer held-out titles in the top 25 and recalls fewer in the top 100 and 500, under both keys, and the key built to favour side tastes widens the centroid's lead on hits. Series (10 viewers on the recent key, 2 on the spread key) agree where they say anything. So the max-merge is a flaw, but a correct merge still does not beat one centroid where picks are chosen: the result is the data's (no real facets in this space), not only the code's. Caveat: the k-means is a reimplementation of production's shape, not its code.

4. **Authorship barely reaches the ranking.** The embedding's canonical text carries directors, but the centroid averages hundreds of titles, so an author's signal is diluted. Measured on stored runs: unwatched films by a director the viewer has played at least three times (none disliked) rank, on average, 16–35% of the way down the viewer's pool (for the ten viewers with more than ten such films), not near the top. Per viewer, viewer C: 40 such titles, mean similarity percentile 0.37 (barely better than chance, 0.5); viewer I: 84 titles, 0.38; viewer B: 47 titles, 0.33. Concrete cases for viewer B (four Wes Anderson films played, three Coen films, a Danny Boyle average rating of 8.5 across *Trainspotting*, *Trance*, *28 Years Later*): *The Grand Budapest Hotel* ranks #341 (similarity rank #1,408), *Barton Fink* #892, *The Prestige* #1,499, *T2 Trainspotting* #4,674. A viewer who has finished three films by one director has said something specific; the recommender reads it only as a faint pull on a 3,072-dimension average. Next from here now has an explicit role-strength rule for exactly this (F-200); the main recommender has nothing equivalent.

5. **The 0.25 recency floor and the 180-day half-life were never measured.** They decide how much a viewer's last six months outweigh the rest (for viewer I 23% of weight comes from 14% of titles watched in the last 90 days). Not a defect in itself; flagged because it is the one weighting in the profile with no forensics entry.

---

## 2. Scoring

**What it does.** `finalScore = (w_s·sim' + w_n·novelty + w_r·quality) / Σw`, then a bounded preference nudge (franchise, genre, interest; era off). `sim'` is the tanh-rescaled cosine. `effectiveBlendWeights` corrects the configured weights so each term's p10–p90 spread over the whole pool matches similarity's (rating ×0.57/0.43; novelty by a per-run gain clamped to 0.7–1.5). Configured movie weights 0.69 / 0.10 / 0.18 become effective 0.69 / ~0.083 / 0.239, so the stated shares are 68% / 8% / 24%. Series: 0.49 / 0.09 / 0.31, effectively 52% / 8% / 40%.

**Strengths.**
- Every term is on a known scale, the run stores the weights it actually used, and the insights panel's arithmetic closes (F-055, F-059). This is unusually honest bookkeeping.
- The quality term earns its place on the holdout (section 7): removing it loses hits in the top 25 for most viewers.
- The preference nudge is small and does what it says: removing it changes 0–3 of 25 movie picks and 0–1 of 12 series picks per viewer.

**Weaknesses.**

1. **The influence the weights claim is measured over the whole pool, but selection happens at the very top, where the shares are different.** `normalizeSimilarity` is a tanh: it spreads the middle of the pool and compresses the top, exactly where the 25 picks are chosen. Novelty and quality are not compressed there. Spread (standard deviation of each weighted term) among each viewer's 200 best-scored films, as a share of the three:

   | viewer | run | similarity | novelty | quality | ranked picks' median similarity rank | picks in top 25 by similarity |
   |---|---|---|---|---|---|---|
   | viewer B | 2 Nov | 35% | 33% | 32% | 98 | 5 |
   | viewer D | 2 Nov | 38% | 30% | 32% | 68 | 6 |
   | viewer M | 16 Oct | 41% | 30% | 29% | 55 | 6 |
   | viewer I | 2 Nov | 39% | 29% | 32% | 54 | 6 |
   | viewer A | 2 Nov | 40% | 29% | 31% | 51 | 5 |
   | viewer G | 16 Oct | 43% | 28% | 30% | 42 | 6 |
   | viewer K | 16 Oct | 38% | 26% | 37% | 66 | 7 |
   | viewer C | 2 Nov | 42% | 22% | 36% | 112 | 3 |
   | viewer N | 16 Oct | 42% | 21% | 37% | 119 | 6 |
   | viewer J | 2 Nov | 42% | 19% | 38% | 50 | 7 |
   | viewer H | 2 Nov | 41% | 19% | 40% | 50 | 7 |
   | viewer F | 16 Oct | 41% | 19% | 39% | 75 | 5 |
   | viewer E | 16 Oct | 43% | 18% | 39% | 205 | 2 |

   A term configured at 8% carries 18–33% of the separation among the contenders, and similarity, configured at 68%, carries 35–43%. The SCORE-DIAG `influence` log reports the whole-pool figure, so it reads as on target while the top of the list is decided differently.

2. **Novelty changes 6 to 19 of 25 movie picks per viewer.** Ablation on stored runs (picks kept when the term is removed, of 25):

   | viewer | kept without quality | kept without novelty | kept without nudge | overlap with top 25 by similarity alone |
   |---|---|---|---|---|
   | viewer B | 11 | 6 | 22 | 6 |
   | viewer M | 13 | 12 | 23 | 6 |
   | viewer D | 14 | 13 | 24 | 7 |
   | viewer A | 14 | 13 | 24 | 8 |
   | viewer H | 9 | 13 | 24 | 7 |
   | viewer I | 13 | 14 | 24 | 7 |
   | viewer C | 7 | 15 | 25 | 4 |
   | viewer K | 9 | 16 | 25 | 7 |
   | viewer E | 6 | 16 | 23 | 2 |
   | viewer F | 9 | 17 | 22 | 9 |
   | viewer N | 8 | 17 | 25 | 6 |
   | viewer G | 15 | 17 | 24 | 12 |
   | viewer J | 11 | 19 | 24 | 8 |

   Series (of 12): without quality 5–9 kept, without novelty 5–10 kept. What novelty brings in is coarse, because it is a genre-level measure: across viewers it added *Sound of Freedom*, *Shang-Chi*, *Thor: Ragnarok*, *Spider-Man: Into the Spider-Verse*, *The Fantastic 4: First Steps* to lists whose holders do not watch those genres much, and for series *IT: Welcome to Derry*, *Yellowstone*, *Landman*. "Has genres you watch half as often" is not evidence of fit; it is a genre lottery weighted to the top of the list. On the holdout, removing novelty is better on every aggregate (mean percentile 0.911 vs 0.907, 44 vs 40 hits in the top 25) and better for 12 viewers against 9 worse (section 7), so the term costs a third of the list for no measurable gain.

3. **Quality also decides a large share of the list, and that is partly right.** Removing it changes 10–19 of 25 movie picks. The titles it brings in are the canon and the acclaimed recent releases (*Hamnet* ×4 viewers, *The Father* ×3, *Blade Runner 2049* ×3, *Spider-Man: No Way Home* ×3; for series *The Wire* ×4, *The Pitt* ×3, *Better Call Saul* ×3, *Band of Brothers* ×3). The cost is convergence: across 19 viewers' current movie lists, *Blade Runner 2049* is a pick for 7, *The Father*, *F1: The Movie*, *Guy Ritchie's The Covenant* and *Wake Up Dead Man* for 5 each. The holdout says quality helps prediction, so this is a trade to make deliberately, not a bug: on the holdout each top-25 title is shared with 2.05 other viewers' lists under the shipped blend against 0.93 under similarity alone (section 7).

4. **A ranked pick's place often rests on quality, but nothing tells the reader so.** Median ranked pick sits at similarity rank 42–205 depending on the viewer, and for viewer E only 2 of 25 picks are in the top 25 by similarity. That is fine as a ranking, but the explanation for such a pick is still written from "the titles in your history it is closest to" (section 5).

---

## 3. Selection and reserved slots

**What it does.** MMR picks the ranked part of the list (`(1−w)·relevance − w·gain·max similarity to what is already picked`), then reserved slots: interests (a fact on the title must match the viewer's phrase, F-158), taste twins (viewers whose watch histories overlap far above chance, F-049), acclaimed titles (rating and vote gate). Settings: movies 2 interest / 2 twin / 1 acclaimed slots, series 1 / 3 / 0.

**Strengths.**
- MMR is gentle and safe: it swaps 31 of 310 ranked movie picks (10%) and 30 of 151 series picks (20%) out of the plain top-N. It does not stop franchise pairs (viewer K's 25 hold *Dune* and *Dune: Part Two*, *Infinity War* and *Endgame*, *The Two Towers* and *The Return of the King*), which is a minor nuisance rather than a fault.
- The interest slot is now honest. Viewer B is the only viewer with interests; both interest picks are real matches and say why (*Children of Men* for "dystopian sci-fi", tagged dystopia and science fiction; *Man Bites Dog* for "dark comedy", tagged dark comedy).

**Weaknesses.**

1. **Acclaimed slots never fire, because of a type bug.** `movie_acclaimed_max_slots` is 1, 149 films pass the gate (rating ≥ 8.2, ≥ 50,000 votes), and there are 0 acclaimed picks for any viewer. `isAcclaimed` tests `Number.isFinite(rating)`; the candidate's `communityRating` comes straight from `m.community_rating`, a NUMERIC column, which node-pg returns as a string (`'8.80'`). `Number.isFinite('8.80')` is false, so every candidate fails the gate. Verified in the container: a row with `community_rating = '8.80'`, `imdb_vote_count = 2890807` gives `isAcclaimed(...) === false`. This is the "NUMERIC arrives as a string" invariant. The setting an admin configured has silently done nothing since it shipped; the slot's budget went back to the ranking.

2. **Twin slots add almost nothing beyond the ranking, while the explanation credits the twin as the whole reason.** A twin slot takes the viewer's best-scoring titles that a twin has watched. On this instance the twins are broad watchers, so that filter rarely bites: of each viewer's own top 100 by score, the twins had already watched 87 (viewer D), 53 (viewer I), 52 (viewer J), 48 (viewer A), 44 (viewer B). Every twin pick on the 2 Nov runs stood at rank 24 to 47 on the viewer's own score against a list of 25 (`twinMatch.ownStanding`), and two were inside the list's range anyway (*Wake Up Dead Man* for viewer I at #24, *Monster* for viewer B at #25). In other words the twin slot mostly means "the next titles down the viewer's own list", relabelled. Meanwhile the prompt orders the model to lead with the twin ("that is why it is in the list, so lead with that"), and every one of the 13 twin explanations does. The standing line softens it ("it nearly made the list by itself"), but the opening sentence of each card still names another viewer as the reason for a pick the viewer's own taste had already placed.

3. **Twin shared titles crowd out the real evidence.** For a twin pick the prompt lists "titles the two of them have both watched, the closest to this film", and the model reads "closest" as the closest in the viewer's history. Three of 13 twin explanations make a false "closest" claim this way:
   - Viewer I / *Wake Up Dead Man*: "The closest thing in your history is The Menu." The evidence row is *Knives Out* (same director, same detective) at cosine 0.831; *The Menu* is a shared title at 0.742.
   - Viewer D / *A Short Film About Love*: "The nearest thing in your history is Shadows In Paradise." The evidence row is *Blind Chance*, also Kieślowski, at 0.823, and it is never mentioned; *Shadows in Paradise* is a shared title at 0.744.
   - Viewer C / *Bugonia*: leads with "The Whale is the closest title the two of you share" (a cramped-interior comparison) while the evidence holds *Kinds of Kindness* and *Poor Things*, both Lanthimos, at 0.810 and 0.787. The director tie is reduced to a closing aside.

   In each case the strongest concrete reason, the same author, was demoted below a weaker title chosen for a different purpose.

---

## 4. Quality

**What it does.** The unified rating (F-167): movies 0.6 audience (refreshed IMDb, else media server, else TMDb) + 0.4 critics (Metacritic and Rotten Tomatoes, rank-mapped onto IMDb), series audience only, mapped to 0–1 by a piecewise curve (8.0 → 0.8, 7.0 → 0.6, 6.0 → 0.4, unrated 0.4).

**Strengths.**
- Coverage is excellent: 12,664 of 12,682 films have an IMDb-based rating, 7,126 with both critic sources; 973 of 993 shows have IMDb.
- Vote count is a gate, never a score (F-069), and picks are not dominated by tiny-sample ratings: of 325 current movie picks, 182 have over 100,000 votes and only 4 have under 2,000.
- On the holdout, ranking by quality alone is far worse than similarity (mean percentile 0.696 vs 0.895 over 30 viewers), but adding it to similarity helps: without it the blend drops to 0.887 and loses 9 of 40 hits (section 7). It is a useful secondary term.

**Weaknesses.**

1. **Titles without critic coverage are scored lower as a class.** IMDb-only films average 6.19, films with critic scores 6.65, because critics review the films that were going to be noticed. Through the curve that is about 0.09 of quality score, roughly a 20th of the pool's similarity spread, against obscure and non-English titles specifically. Small, but it points the same way as the convergence in section 2.
2. **It is applied twice in effect.** The acclaimed slot (when fixed) and the quality term both reward the same thing; with the term already carrying 29–40% of the separation at the top, an acclaimed slot is close to redundant for most viewers. Worth deciding before fixing the bug in section 3.

---

## 5. Reasoning: explanations, evidence and the insights panel

**What it does.** For each pick, `storeEvidence` stores the three nearest titles in the viewer's history (raw cosine, `EVIDENCE_HISTORY_LIMIT` = 5,000, favourites first). An optional decision model judges whether each is a concrete connection; `evidenceSupportsCause` turns that into the heading ("closest in your history" vs "context only"). The explanation model gets the pick (genres, director, keywords, 600 characters of synopsis, analysis grounding), a rating word, slot markers, the evidence with short synopses, and a viewer block: the Watcher Identity, top genres and a list labelled "Most watched/favorite films".

**Strengths.**
- The writing is specific and mostly grounded. 286 of 310 ranked movie explanations (92%) name at least one of their own evidence titles, and 141 of 151 series ones. Claims about the viewer's record largely check out: in movie explanations, 48 of 54 "you rewatched / keep going back to X" statements matched to a history title are supported by a play count above 1, and 16 of 18 "your favourite X" statements by a favourite flag or a rating of 7+. The misses mix matcher noise with real errors, which share one cause (weakness 1 below): "That is the same pleasure Judgment at Nuremberg gives you" (viewer F, never played it), "the same thing you go back to in The Accountant²" (viewer N, played once); and "favourite" said of a title that was only watched often (viewer F's *The Baader Meinhof Complex*, 11 plays, no favourite flag; on the series side viewer C's *Special Ops: Lioness*), because the prompt's list is labelled "Most watched/favorite". Where the director is a real tie, it is used: 70 ranked movie picks have a director the viewer has played before, and 44 of those explanations name him or her (*The Match Factory Girl* for viewer D is built entirely on Kaurismäki, correctly).
- Reserved-slot picks are labelled as such, and the old failure (inventing a watch-history reason for a slot pick) is gone.

**Weaknesses.**

1. **Unwatched bookmarks are presented as watched evidence.** Using a bookmark as a signal is intended (section 1); telling the viewer they watched it is not. The evidence pool is `getWatchHistory`, gated on `played OR is_favorite` and ordered favourites first, so unwatched favourites are in it, labelled "⭐ a favorite of theirs". Across enabled viewers 238 of 975 movie evidence rows (24%) are films the viewer has never played. Per viewer: viewer A 48 of 75 rows, all 25 picks affected; viewer B 44 rows, 22 picks; viewer G 38 rows, 21 picks; viewer C 35 rows, 21 picks; viewer F 27 rows, 21 picks. The explanation then says, for viewer F / *Seven Days in May*, "That is the same pleasure Judgment at Nuremberg gives you" — viewer F has never played *Judgment at Nuremberg* (`played = false`, favourite, 0 plays). The same titles fill the evidence carousel on the insights panel under "Why we think you'll like this". Series evidence is clean (0 of 466 rows), because series history has no such rows.

2. **The viewer block shows bookmarks as favourite films.** `getUserTasteContext` lists 15 titles "by play count and favorite flag", ordered `is_favorite DESC` first. For viewer F 9 of the 10 titles the prompt shows are unwatched (*The Third Man*, *Das Boot*, *Chinatown*, *Sophie Scholl* …); viewer K, viewer A and viewer G 6 of 10. The model is told these are their favourites and writes accordingly. The same list mixes the other way too: a film watched often but never flagged is presented as a favourite (the list is labelled "Most watched/favorite films").

3. **The 0.70 evidence floor no longer separates anything; the decision model is doing all of it.** All 325 current movie picks have a nearest-watched title at or above 0.70 raw cosine (lowest 0.718, mean 0.75–0.80 per viewer). The nearest of up to 5,000 history titles is almost always close, so a fixed floor on a maximum rises with history size and never refuses. Where the decision model is on (it judged 308 of 325 picks), it found no concrete connection for 116 of 310 ranked movie picks (37%; per viewer from 2 of 25 for viewer F to 15 of 25 for viewer H) and 70 of 151 series picks. Without the decision model, every one of those would be headed "Why we think you'll like this".

4. **For a third of ranked picks the system has no true reason to give, and still writes one from the evidence.** In 93 of those 116 "context only" movie picks the explanation still names an evidence title, usually framed as a soft link ("those two films suggest you have patience for exactly that", viewer N / *Hamnet* with evidence judged 0.11–0.29). The real driver for these picks is the centroid plus quality plus novelty (section 2), none of which the prose may name except the rating word. Sometimes the model works this out and says so ("This is a well-received film you have not seen", viewer E / *The Life of Chuck*), which is the honest answer; nothing in the prompt asks for it.

5. **Taste-only generalisations are common but mostly tied to the pick.** 102 of 445 movie explanations (all runs, 23%) contain a viewer generalisation ("the corner of horror you keep choosing", "the formula you keep choosing"). Read in context, most attach it to a stated property of the pick ("It all happens inside a house, which is exactly the corner of horror you keep choosing"), which is the right shape. The weak ones carry a generalisation lifted from the Watcher Identity with no checkable link to the pick: viewer I / *The Holdovers* opens its contrast with "Where so much of what you watch treats people as adversaries", a paraphrase of the identity's "films that treat relationships as a contest"; viewer N / *Avatar: The Way of Water* opens with "Your viewing has a clear pattern of the biggest franchises on their second or third chapter … this slots straight into that habit" while the decision model judged all three evidence titles not a concrete connection (0.11–0.46). The system prompt has no rule that a taste fact may only be used when the pick has the quality in question; the operator's concern is real but this is the smaller of the reasoning problems here.

6. **The October checker numbers cannot be used as rates.** The shadow checker (`explanation_checks`, 5 Oct, older prompt) flagged 75–100% of the explanations a human later accepted (22 labels). It is a pointer to cases, not a measurement.

---

## 6. Discovery (missing titles for Seerr)

**What it does.** Candidates from TMDb discover/recommendations/similar and Trakt, embedded from TMDb metadata into the viewer's space (F-104), scored `(0.6·sim + 0.4·popularity + 0.2·recency + 0.1·source) / 1.3`, then a franchise nudge. Similarity is min-max normalised over the pool; popularity is normalised within each source and shrunk.

**Strengths.**
- The taste term exists now: every stored candidate (every viewer, both media types) has a vector, so the old constant-0.5 similarity (F-104) is fixed.
- Library exclusion works at run time: of 10,369 stored candidates for enabled viewers, 16 rows are in the library now; the 14 film rows are two titles (*Hope*, *Vanya on 42nd Street*) added to the library on 17 Nov, the day after the run stored them.

**Weaknesses.**

1. **Popularity decides the top of every list, so every viewer gets the same list.** Spread (standard deviation) of each weighted term among each viewer's top 20: popularity 0.09–0.12 for every viewer and media type, similarity 0.03–0.12 (median about 0.06); popularity is the larger in 25 of 26 lists (the exception is viewer F's movies, 0.116 against 0.101). Only 5–14 of a viewer's top 20 are in their top 20 by taste. Across the viewers' movie lists, *Other Mommy* and *Hope* (both 2026) are in the top 20 for all 13, *Spider-Man: Brand New Day* for 12, *Godzilla Minus Zero* and *A Story of Derry* for 11. Series: *Malcolm in the Middle* and *The Summer I Turned Pretty* for 12 of 13, *Law & Order: SVU* for 9. Viewer B, whose series taste is *The Wire* / *Slow Horses* territory, has *The Summer I Turned Pretty* second.
2. **A title the taste term ranks near the bottom still reaches the top five.** Viewer D's movie top five holds *Spider-Man: Brand New Day* at similarity 0.25 and *Wildwood* at 0.24 (min-max scale, so bottom quarter of their own pool), carried by popularity 0.98 and 0.96. A request list that ignores the requester's taste is the most expensive kind of wrong, because it turns into downloads.
3. **Min-max normalisation of similarity amplifies this.** Popularity is near-uniform on 0–1 by construction; similarity's min-max range is set by the two most extreme candidates in a pool of ~300–580, so most candidates sit in the upper-middle of it and the term separates little among the leaders. This is the same problem the main recommender solved with its z-score rescale.

---

## 7. Holdout results

Each variant ranks every film the viewer has not trained on. "Mean percentile" is the macro mean over viewers of each viewer's median percentile of their 20 hidden titles (higher is better); "hits" is the number of hidden titles that land in the top 25, summed over viewers; "per viewer" compares each variant with the shipped blend on median percentile (differences under 0.005 count as ties); "titles by a proven director in top 25" is the mean count; "shared" is how many other viewers' top 25 the average title also appears in (lower means more personal).

**Movies, 30 viewers, production centroid:**

| variant | mean percentile | hits in top 25 | recall@100 | per viewer vs shipped (better / worse / tie) | proven-director titles in top 25 | shared |
|---|---|---|---|---|---|---|
| similarity only | 0.895 | 42 | 0.162 | 8 / 17 / 5 | 4.7 | 0.93 |
| **shipped blend** | **0.907** | **40** | **0.169** | — | 5.1 | 2.05 |
| without quality | 0.887 | 31 | 0.144 | 5 / 19 / 6 | 4.2 | 0.95 |
| half quality | 0.899 | 40 | 0.162 | 6 / 14 / 10 | 4.8 | 1.50 |
| without novelty | 0.911 | 44 | 0.188 | 12 / 9 / 9 | 5.5 | 2.22 |
| shipped + author 0.03 | 0.909 | 40 | 0.171 | 7 / 1 / 22 | 8.0 | 1.97 |
| shipped + author 0.06 | 0.911 | 39 | 0.171 | 10 / 2 / 18 | 11.2 | 1.83 |
| shipped + author 0.10 | 0.911 | 40 | 0.175 | 9 / 3 / 18 | 15.1 | 1.61 |
| **without novelty + author 0.06** | **0.915** | **45** | **0.193** | **18 / 7 / 5** | 11.2 | 1.93 |
| quality only | 0.696 | 1 | 0.023 | 1 / 29 / 0 | 1.8 | 25.2 |
| vote count only | 0.814 | 6 | 0.043 | 5 / 25 / 0 | 5.7 | 24.4 |

"Author" adds `weight × min(1, n/3)` to the score, where `n` is how many training films (finished, not disliked) share the candidate's director; for series it uses the creator (`COALESCE(directors, tmdb_creators)`).

**Movies, bookmark weighting** (the 15 viewers whose unplayed favourites carry at least 30% of the production centroid; "low" weighs a bookmark at its relevance grade 0.3 at the recency floor, "exclude" drops it):

| centroid | mean percentile, similarity only | mean percentile, shipped blend | hits in top 25, shipped | recall@100, shipped | per viewer vs production (better / worse) |
|---|---|---|---|---|---|
| production (bookmarks undecayed, ×1.5) | 0.870 | 0.890 | 22 | 0.161 | — |
| bookmarks low | 0.901 | 0.913 | 25 | 0.193 | 8 / 5 |
| bookmarks excluded | 0.892 | 0.905 | 20 | 0.174 | 7 / 5 |

**Movies, the agreed favourite rules** (second run, same split; the library had grown to 12,686 films, so the shipped baseline reads 0.909 here):

- *bookmark 0.85*: a favourite never played weighs 0.85, no ×1.5, decayed from when its row first appeared (`watch_history.created_at`; anything from before the install reads 17 Jan 2026, so it counts as older).
- *favourite rule*: a watched favourite gets the ×1.5 only when 20+ other films were played since its last play, or 90+ days passed, or it was played more than once; otherwise it counts as a plain watch.

| centroid, blend | viewers | mean percentile | hits in top 25 | recall@100 | recall@500 | per viewer vs shipped (better / worse) | shared |
|---|---|---|---|---|---|---|---|
| production, shipped | 30 | 0.909 | 40 | 0.170 | 0.443 | — | 2.05 |
| bookmark 0.85, shipped | 30 | 0.916 | 39 | 0.174 | 0.440 | 7 / 5 | 2.36 |
| favourite rule, shipped | 30 | 0.909 | 40 | 0.170 | 0.443 | 0 / 0 | 2.06 |
| both rules, shipped | 30 | 0.917 | 39 | 0.174 | 0.441 | 7 / 6 | 2.37 |
| both rules, no novelty + author 0.06 | 30 | **0.922** | **46** | **0.193** | **0.471** | **17 / 5** | 2.17 |
| production, shipped | 16 viewers with ≥ 30% bookmark weight | 0.899 | 25 | 0.180 | 0.413 | — | |
| bookmark 0.85, shipped | same 16 | 0.914 | 24 | 0.191 | 0.414 | 6 / 2 | |
| both rules, no novelty + author 0.06 | same 16 | 0.914 | 29 | 0.208 | 0.442 | 7 / 2 | |

Read: the 0.85 bookmark weight moves the affected viewers' hidden titles up (0.899 → 0.914, 6 better / 2 worse) at no cost to hits. The favourite rule changes no ranking at all: the rows it holds back are few and recent, and a ×1.5 on a handful of titles does not move a centroid of hundreds. It is a correctness rule (do not call a leftover bookmark flag "loved"), and it matters more for the explanation wording than for the score. One cost to note: down-weighting bookmarks makes lists slightly less personal (shared 2.05 → 2.36), because a viewer's watchlist was pulling them away from the common canon; the author term wins most of that back (2.17). The full package, both rules plus novelty off plus the author term, is the best result measured: better than shipped for 17 of 30 viewers, worse for 5.

**Series with show-level favourites** (11 viewers, reading `user_watching_series` as the favourite flag): the favourite rule is neutral (1 better / 0 worse, hits 21 against 23). The show-favourite fix itself cannot be scored by this holdout: reading show favourites also changes the answer key (finished-and-favourited titles grade higher), so before and after are not graded on the same answers. It stands on the correctness argument in section 1.

**Series, 9 viewers** (too few to decide anything; reported for the direction): shipped 0.844 mean percentile against 0.819 for similarity only, 0.815 without quality, 0.841 without novelty; 17 hits in the top 12 for both shipped and similarity. The creator term changes nothing for series (creators rarely repeat in a viewer's history).

**What this says.**
- **Quality earns its weight.** Removing it loses 9 of 40 hits and is worse for 19 of 30 viewers; halving it costs a little on every measure. It also costs personalisation: each top-25 title is shared with about two other viewers instead of one. That is the trade the current weight makes, and the holdout supports making it.
- **Novelty does not.** Removing it is better on every aggregate (0.911 vs 0.907, 44 vs 40 hits, recall@100 0.188 vs 0.169) and per viewer 12 better / 9 worse. Together with section 2 (a third of each list swapped by a genre lottery) this is the clearest change on offer.
- **An author term is cheap and safe, and does what the operator expects.** At 0.06 it is neutral-to-positive on prediction (10 better / 2 worse, the rest unchanged) while doubling the proven-director titles in the top 25 (5.1 → 11.2) and making lists more personal (shared 2.05 → 1.83). Without novelty and with the author term, the blend is the best variant measured: better than shipped for 18 of 30 viewers, worse for 7.
- **Down-weighting bookmarks helps the viewers it affects**, and dropping them entirely is worse than down-weighting, which supports keeping them as a signal. At 0.85 with a date (the agreed rule) the affected viewers go 0.899 → 0.914; a much lower weight (0.11) does about the same on percentile with a few more hits, so 0.85 is not leaving much on the table. A caveat on this one: the answer key is recent *watches*, so a centroid built from watches is favoured by construction; the size of the gain is an upper bound.
- **Caveat on the whole section.** "Predicts the next watch" rewards the obvious; that is why quality and vote count look as they do, and why similarity alone can tie on hits. None of these numbers is a target, and none of the proposed changes is justified by the holdout alone: each one is also backed by a failure seen on real lists above.

---

## Proposals, ranked by impact

Impact means how many viewers and picks a change reaches and how wrong the current behaviour is (a false statement outranks a weak ranking). Cost uses the repo's terms: a re-embed, `rebuild-taste-profiles`, a regenerate (new runs; explanations are rewritten only for picks whose inputs changed, F-164), or the explanation refresh job (rewrites text from stored runs, no rescoring). None of these needs a re-embed.

| # | proposal | expected effect | cost |
|---|---|---|---|
| 1 | **One favourites rule for both pipelines, for the score and for the words.** One pure module with a test, read by the taste builder and both explanation generators: (a) a *bookmark* (favourite, never played; for shows, a show favourite with no episode played) weighs 0.85 of a watch, no ×1.5, decayed from when it appeared (`watch_history.created_at` for films, `user_watching_series.added_at` for shows); (b) a *watched favourite* gets the ×1.5 only when still flagged after the viewer moved on: 20+ other titles played since (films for films, shows for shows), or 90+ days, or played more than once; otherwise a plain watch; (c) the series side reads the show-level favourite (`user_watching_series`) for watched shows too, not only episode flags; (d) evidence ('closest in their watch history') and the viewer's film list come from watched titles only, with bookmarks on their own prompt line, "on their watchlist, not seen yet", and a rule never to say they watched, enjoyed or rewatched one; "a favorite of theirs" only for a favourite that passes (b). | Bookmarks stay a signal at the intended strength: affected viewers' holdout 0.899 → 0.914 (6 better / 2 worse), viewer B's movie taste stops being three-quarters watchlist. Removes the 238 of 975 movie evidence rows that are unseen films and the false "the pleasure X gives you" statements (21–25 of 25 picks for viewer A, viewer B, viewer G, viewer C, viewer F). Restores the favourite signal on 66 watched shows (viewer J 28). Rule (b) moves no ranking measurably; it keeps a leftover bookmark flag from being called "loved". | Code in `taste-profile/builder.ts`, `movies/taste.ts`, both explanation generators, the evaluation harness's series history. `rebuild-taste-profiles`, then a regenerate (evidence is stored per run, so the refresh job cannot fix it). |
| 2 | **Discovery: stop popularity deciding the list.** Rescale taste similarity the way the main recommender does (z-score + tanh over the pool) instead of min-max, and make popularity a tie-breaker or a gate (minimum votes already exists) rather than 31% of the blend. Measure the cross-viewer overlap of the top 20 before and after. | Today every viewer shares the same top films and a bottom-quarter taste match reaches a top five. Requests turn into downloads, so this is the most expensive wrong answer in the system. | Code in `discover/scorer.ts`; the next discovery run (candidate embeddings are cached). |
| 3 | **Set novelty to 0 for movies and series**, and change the SCORE-DIAG `influence` figure to measure spread among the top 200 instead of the whole pool. | Stops a genre-level coin flip from replacing 6–19 of 25 movie picks; holdout better on every aggregate and for 12 of 30 viewers against 9. The diagnostic then shows the shares that decide the list. | Admin setting (bumps `scoring_updated_at`, so the gate regenerates everyone on the next scheduled run); a logging change. |
| 4 | **Add an author term**: director for films, creator for shows (`COALESCE(directors, tmdb_creators)`), as `0.06 × min(1, n/3)` where n is how many of the viewer's finished, not-disliked titles share it, in both pipelines, shown on the insights panel and given to the explanation writer as a stated fact ("same director as X, which they finished"). Use F-200's role table if writers or leads are added later. | Holdout neutral-to-better (10 / 2 / 18 at 0.06; with novelty off, best variant measured at 18 better / 7 worse), proven-director titles in the top 25 double (5.1 → 11.2), lists become more personal. Fixes cases like *The Grand Budapest Hotel* at #341 for a viewer with four Wes Anderson films. | Code in both pipelines, panel, prompt; regenerate. No re-embed: the credits are already columns. |
| 5 | **Twin picks: say what actually happened.** Lead with the twin only when the pick's own standing is `strong` or `far`; for `inside` and `near` lead with the pick's own evidence and mention the twin second. Present twin shared titles as "you have both watched", after the evidence, and never as "closest". Optionally drop twin slots whose fillers rank inside twice the list on the viewer's own score, since they add nothing. | Fixes the three false "closest" claims found in 13 twin explanations and stops same-director evidence being demoted (*Bugonia*, *A Short Film About Love*, *Wake Up Dead Man*). | Prompt change in `explanationPrompt.ts`; explanation refresh job (no rescoring). The optional slot rule needs a regenerate. |
| 6 | **Give a reason that is true when the evidence is not one.** When the heading is "context only", tell the writer that the pick is a close overall match to their taste and (when it is) well rated, and that the listed titles must not be offered as the reason. Retire or re-derive the 0.70 floor: as a fixed bar on the best of up to 5,000 history titles it refuses nothing (325 of 325 picks pass); without the decision model every pick claims a cause. | The 37% of ranked picks with no concrete link stop inventing one from unrelated titles. | Prompt change; refresh job. A re-derived floor is a code change. |
| 7 | **Fix the acclaimed gate**, after deciding whether the slot is still wanted (quality already carries 29–40% of the separation at the top). Cast `community_rating::float8` in the candidate query, or coerce in `isAcclaimed`. | One pick per viewer becomes a 8.2+, 50k-vote title they have not seen, as configured. | One-line code change; next run. |
| 8 | **One rule for taste facts in the prompt**: a statement about the viewer's taste must name the quality of this pick it refers to. | Removes the generalisations with no link to the pick (section 5, weakness 5). Small. | Prompt; refresh job. |

**Status (2026-11-23): proposals 1, 4, 5 and 7 are pushed to `dev`, not yet deployed; proposal 3 is built on `dev` for movies only.** Proposal 1 (`8cdf024f`, F-201) takes effect after `rebuild-taste-profiles` and a regenerate. Proposal 4 (`ad33b782`, F-202) is on at 0.06; re-measured as built, movies 7 better / 3 worse / 20 tie, series neutral; its migration triggers a regenerate on the next scheduled run. **Proposals 5 and 7 are built on `dev`** (F-203): the acclaimed gate reads the rating as a number, and a twin pick the viewer's own score already placed leads with their own viewing, with shared titles never called the closest. Proposal 5's optional slot rule (dropping twin slots that only relabel the viewer's own next titles) is built on `dev` as of 2026-11-25 (F-209): a twin keeps its slot only when its best title ranks below twice the list on the viewer's own score; it takes effect with the regenerate its rule version triggers. **Proposal 3 is built for movies only** (F-205): migration `0229` sets movie novelty to 0 and SCORE-DIAG reports `influenceAtTop`. Re-measured on the 22 Nov holdout against the blend as deployed (author term on), movies were better without novelty (0.919 → 0.921 mean percentile, 39 → 47 hits, 11 viewers better / 8 worse); series were worse (0.852 → 0.844, 2 better / 6 worse), so series keep it.

**Proposal 2 is built on `dev` (2026-11-28, F-211):** the weight was the defect, not the similarity scale. Re-ranking the stored lists offline, the z-score + tanh rescale did no better than min-max at equal weights (tanh compresses the top), while lowering popularity and recency to 0.1 put 14–15 of each viewer's 20 best taste matches in their top 20 (from 9–10) and cut the mean overlap between two viewers' top 20s from 0.17 / 0.14 to 0.07 / 0.03. The shipped defaults are now 0.6 / 0.1 / 0.1, and the admin panel measures each term's influence among each viewer's top 20. This instance saved 0.6 / 0.4 / 0.2, which the new defaults do not touch: the popularity and recency sliders have to be lowered on the Discovery tuning page.

**Proposals 6 and 8 are built on `dev` (2026-11-27, F-210):** a ranked pick whose evidence is context only gets a true reason line (a close match to their viewing as a whole, well received when it is, a same-director/creator tie when there is one), and both prompts require a taste statement to name the quality of the pick it refers to. The 0.70 floor was re-measured against the decision model's verdicts rather than re-derived: no cosine cut agrees with them much better than passing every pick (movies 0.623 → at best 0.636), so it stays as the no-model fallback. Takes effect on the next run (the system prompt changed, so every explanation is written again) or through the refresh job.

**Finding 1.3 acted on (2026-11-25, F-206):** the multi-cluster code is removed on `dev`. Every viewer is one taste centroid, as every stored profile already was; `user_taste_clusters` keeps its one row for Discovery and the dispersion score. No rebuild or regenerate needed.

**Diversity measured (2026-11-25, `diversityNudge.mjs`), two findings:**

- **Movie diversity has done nothing since 2026-08-24.** `getMovieEmbeddings` (`recommender/movies/embeddings.ts`) strips brackets with `/[[]]/g`, which matches only the two-character string `[]`, so every movie vector's first and last numbers parse as NaN; `similarityFromEmbeddings` then drops the vector as unusable, every redundancy is 0, and MMR returns plain score order whatever the weight. Introduced by `5c42c66d`; the series loader has the right pattern. Re-run with correctly parsed vectors, the admin's 0.07 changes 0–2 of each viewer's ranked picks (10 of 310 across 13 enabled viewers) and lowers mean pairwise similarity of the list by at most 0.008. The same loader feeds the legacy movie taste fallback (`buildLegacyTasteProfile`), which would average NaN into two dimensions; it runs only when no profile can be built.
- **Fixed and re-measured (F-207):** every vector read as text now goes through one tested parser (`lib/vectorText.ts`). Holdout with the shipped selector (`diversitySweep.mjs`, every viewer, 20 most recent engaged titles hidden). Hidden titles caught in the list:

  | diversity weight | movies, 29 viewers × 25 | picks changed per list | series, 10 viewers × 12 |
  |---|---|---|---|
  | 0 (what shipped for movies) | 42 | 0 | 22 |
  | admin × 0.7 (0.049 / 0.077) | 43 | 0.7 | 22 |
  | admin (0.07 / 0.11) | 43 | 1.1 | 22 |
  | admin × 1.2 (0.084 / 0.132) | 42 | 1.3 | 22 |
  | 0.2 | 45 | 3.6 | 22 |
  | 0.3 | 45 | 5.2 | 22 |
  | 0.5 | 41 | 10.1 | 23 |

  Diversity costs no accuracy up to about 0.3 (movie lists' mean pairwise similarity 0.721 at 0, 0.711 at 0.3); the hit differences are a few titles in 725 picks, so the holdout says what diversity does not lose, not what it gains. At the admin's 0.07 it now changes about one movie pick per list; 0.2 changes three or four. The nudge's ×0.7 / ×1.2 moves nothing measurable.
- **The dispersion nudge measures history size and embedding space, not taste, and moves almost nothing.** Every enabled viewer's profile is centred, where distances run 0.62–0.80 or above, so the stored score sits at 0.64–1.0 and rises with item count (20 titles 0.79, 353 titles 0.98, 400+ clamped at 1). Result: most viewers get the "eclectic" ×1.2, the broadest histories (clamped at 1) get nothing, and the two series viewers cut ×0.7 have 4 and 6 shows. Applied through the shipped selector, ×1.2 or ×0.7 against the admin's weight changes no movie pick and one series pick for 2 of 13 viewers. The four raw-space profiles (all with access off) score exactly 0 and are left alone, which is why the review's "×0.7 for everyone" was wrong.

  **Acted on (2026-11-25, F-208):** the nudge is removed on `dev`; every viewer without their own setting gets the admin's diversity weight. The score is still measured and stored on each build, now with its unclamped raw distance (`raw_dispersion`, migration `0230`), to be measured again if the embeddings change (title analysis).

Proposal 1 is one change with four parts and one rebuild plus one regenerate; the 20-titles and 90-days thresholds are judgement calls, kept as named constants. 3 and 4 are the best-measured scoring change and can share that regenerate: with 1, 3 and 4 together the holdout gives the best result measured (mean percentile 0.922 against 0.909, 46 hits against 40, better for 17 of 30 viewers, worse for 5).

---

## Summary: the five most important findings

What works: mean-centred retrieval (beats raw for 27 of 33 viewers, sort-by-rating for 30 of 33), a quality term that measurably helps, a small preference nudge, honest interest slots, and explanations that are specific and mostly grounded in each pick's own evidence (92%).

1. **Favourites are weighted and worded wrongly on both sides.** A bookmark ("want to watch") is meant to be a signal worth a little less than a watch. On the movie side it weighs 3–6 times a watch (no recency decay, plus the ×1.5 "loved it" bonus), carrying up to 85% of a taste profile, and it is shown to the explanation writer as a watched favourite: 24% of movie evidence rows are unwatched films, producing statements such as "the same pleasure Judgment at Nuremberg gives you" to a viewer who has never played it. On the series side, where favouriting is done at show level, a favourited show loses its favourite signal entirely once the viewer starts watching it (66 watched shows across 10 viewers). The two pipelines have drifted in opposite directions.
2. **Discovery lists are decided by popularity.** In 25 of 26 viewer lists popularity separates the top 20 more than taste does (typically by about 1.8×); every viewer shares the same films, and a title in the bottom quarter of one viewer's taste reaches their top five. This list feeds Seerr requests.
3. **Novelty, configured at 8% of the blend, carries 18–33% of the separation where picks are chosen** and replaces 6–19 of each viewer's 25 movie picks with genre-lottery titles. The holdout is better without it on every aggregate. The weight correction works over the whole pool; the tanh rescale compresses similarity at exactly the top.
4. **Authorship barely reaches the ranking.** Unwatched films by a director a viewer has finished three times rank on average 16–35% of the way down their pool (*The Grand Budapest Hotel* #341 after four Wes Anderson films). An explicit author term at 0.06 doubles such titles in the top 25 without hurting prediction; with novelty removed it is the best variant measured (better for 18 of 30 viewers, worse for 7).
5. **Two of the three reserved slots do not do what they say.** Acclaimed slots have never fired, because `isAcclaimed` receives a NUMERIC column as a string. Twin slots mostly relabel the viewer's own ranks 24–47 (twins had already watched up to 87 of a viewer's own top 100), yet every twin explanation opens by naming the twin as the reason, and three of 13 call a shared title "the closest thing in your history" over a same-director evidence title at a higher cosine.
