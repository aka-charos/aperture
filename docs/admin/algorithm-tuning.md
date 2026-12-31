# Algorithm Tuning

Configure the recommendation algorithm: weights, run size, when runs skip, and the reserved slots that guarantee certain kinds of picks.

## Where It Lives

Admin console → **Recommendations** → **Algorithm & weights** (`/admin/recommendations/algorithm`) — organized as **Selection / Weights / When to regenerate / Reserved slots**, with separate **Movies** and **TV Series** cards.

## Weights

Four factors, defaults **40 / 0 / 20 / 20** for movies and **40 / 20 / 20 / 20** for series:

| Weight | What it scales |
|--------|----------------|
| **Similarity** | Closeness to the user's taste profile |
| **Genre Discovery** (novelty) | Reward for less-watched genres around a familiar anchor. **Off by default for movies (0)**: among the films competing for the list it carried far more weight than its slider showed, and movie lists predicted what viewers watched next better without it. Series keep it: in the same test their lists did slightly worse without it, though on too few viewers to settle the question |
| **Rating** | The unified quality rating: the refreshed IMDb rating, plus Metacritic and Rotten Tomatoes for movies (audience 60 / critics 40); series use IMDb alone |
| **Diversity** | Variety across the final selection (applied at selection, via MMR, never to the score) |

The first three are blended by their **shares**, so they do not have to add up to 100%; 0.4/0.2/0.2 and 0.8/0.4/0.4 are the same blend. The chip beside them shows those shares. Diversity is separate because it only shapes which of the scored titles are picked.

There is deliberately **no popularity weight and no recency weight**. Three further controls bend the final score:

- **Preference nudge** (default 0.5, Off = 0): how far a user's franchise, genre and stated-interest affinities move a title's score toward the top
- **Decade preference** (default Off): favours the decades a user watches more than the library would predict
- **Director or creator you keep watching** (default +6%, Off = 0, at most +30%): adds that many points to the match of a film by a director, or a show by a creator, the user has watched three titles by; one or two titles give a third or two thirds of it. Only titles the user liked count towards the three (rated 7 or more, or finished without a rating). A 6 keeps the person's record positive without counting, a 5 counts for nothing, 4 or less counts against, and someone whose record with the user is mixed gets nothing. It is added after the preference nudge, and the insights panel shows it as its own step, naming the titles
- **Close to films they liked** (films only; default +6%, Off = 0, at most +15%): adds up to that many points to the match of a film that is among the closest to films the user liked (rated 7 or more, or finished without a rating). Closeness comes from two lists per liked film: the order a language model gave it for [Next from here](next-from-here.md), where it has one, and its nearest films by similarity. No model is asked during a run. It grows with the user's history: nothing up to 50 liked films, full from 150, so new users' lists don't change. For someone with a long history expect 4 to 9 of 25 picks to differ. The insights panel shows it as its own step and names the films; the explanation may name them too.

Users can turn on their own weights and watch history depth in their settings; everything else on this page is admin-only.

## Selection Size

- **Recs Per User** (`selectedCount`) — default **20** per media type (guidance: 20–30 movies, 10–15 series). Reserved slots come out of this number, not on top of it
- **Max Candidates** (`maxCandidates`) — how many titles retrieval returns for scoring; the slider tops out at your library size, which is the most that can ever be scored
- **Watch History Depth** — default **200**; builds a stand-in taste profile for a user who has no taste profile yet. Ranking does not use it, and neither does the evidence under each pick, which searches up to 5,000 titles of the user's history

## When to Regenerate

A **scheduled** run skips a user when nothing changed:

- **New titles before regenerating** — at least 12 new movies / 6 new series since the last run
- **Maximum days between runs** — 35 days, after which a run regenerates regardless

A new watch or rating, a change to the user's own preferences or taste profile, and a change to a scoring setting on this page each count as a change too. Manual runs (per-user, or **Run** in Jobs) always execute. Changing only these two thresholds does not by itself regenerate anyone.

## Reserved Slots

Guaranteed pick types, all spending from the same per-user budget; the card shows how the budget splits, and each slider's maximum is what the others leave:

| Slot | Default | Meaning |
|------|---------|---------|
| **Reserved for stated interests** | 3 | Titles matching interests the user wrote in their settings |
| **Borrowed from a taste twin** | 4 | Titles watched by a viewer whose history overlaps the user's far more than chance. **How close a match must be** sets the bar (higher is stricter). A twin earns a slot only when its best title ranks below twice the list on the user's own scores; a twin whose titles the user's own list would reach anyway hands the slot back |
| **Reserved for acclaimed titles** | 0 (off) | Widely acclaimed titles the user would otherwise not be shown: rating at least 8.3 from at least 50,000 votes, both editable |

A reserved pick is still ordered by the user's own scores, so each user gets different ones. Its explanation and its insights panel say which slot it came from. A taste twin whose best title the user's own scores already place inside or just outside the list gets no slot at all: the slot goes back to the user's own ranking, since the twin would only relabel the next titles down. Older picks of that kind are explained from the user's own viewing first, with the twin second. A taste twin is never named, except to a user connected to them.

Changes apply to the next run. To apply them to everyone now, run the recommendation jobs from [Jobs](movie-jobs.md).

---

**Related:** [AI explanations](ai-explanations.md) · [Decision model](decision-model.md) · [Movie jobs](movie-jobs.md) · [Text generation models](text-models.md)
