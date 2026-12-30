# Next from here

The admin side of [Next from here](../features/next-from-here.md): how many suggestions every title's page shows in its right column, and the language model that can put them in order.

## Where It Lives

Admin console → **Recommendations** → **Next from here** (`/admin/recommendations/next-from-here`):

- **"Suggestions on a title page"**: 12 by default, from 1 to 50.
- **"List titles in the model's order"**: on by default, here, in the assistant and in the Media Graph, with how many titles have been ordered, by which model, and a **Remove** button for each model's lists.

## What the Number Controls

Every movie and series page shows Next from here beside the title: the titles closest to it in feel that the viewer hasn't seen, films and shows together, each with the reason it was picked. This number is how many the page asks for. It doesn't change the full Next from here page, the map, or anything the recommender does.

The page lays its posters out in whole rows, so it can show a few fewer than you set. With 12 on a five-column grid it shows 10.

## Why It Stops at 50

Suggestions are ordered by how close they feel to the title, and that closeness comes from a search of the nearest titles in your library: 50 of the same kind, plus 25 of the other (shows for a film, films for a show). When someone has already seen too many of those to fill the list, the search goes further, up to 200 of the same kind and 100 of the other. A longer list would need that slower search on every title's page.

The closer to 50 you set it, the more often a page needs the wider search, and the suggestions take a moment longer to appear.

At least one suggestion is always shown. No value turns the column off.

## Ordering by a Language Model

Similarity compares descriptions, so it can put a title high for a number, a place or a word: *9* near *Session 9*, *The Conjuring 2* near *Paddington 2*. A language model knows the titles themselves. Given the nearest ones, it picks up to 30 that really feel alike, and adds up to 15 titles of its own that the comparison missed; only those your library holds are kept. That one list, best first, leads on the title's page, on the Next from here page and in **Take me somewhere**. It also leads when someone asks the [assistant](../features/ai-assistant.md) for something like a title, and around each poster of the [Media Graph](../features/explore.md). The recommendations themselves don't use it. On a real library this beat the similarity order for films and for shows.

**What to expect:**

- Nothing changes until a title has been ordered. A title without an order keeps the similarity order.
- An order is made once per title, stored, and shared by everyone. What each person has already seen, and the libraries they can open, are left out when the page is drawn.
- The model's own titles lean towards well-known American ones, so it is told not to favour them, and the nearest titles in your library stay the larger part of the list. For a title it knows little about, such as an old local comedy, it adds next to nothing and the nearest titles carry the list.
- The model gets titles, years, genres, keywords and synopses. It never gets anyone's viewing.
- A title added later keeps the place similarity gives it in those lists, until it has been asked about too.
- Switching **List titles in the model's order** off keeps the stored orders, so you can switch back at any time.
- **Remove** deletes the lists one model made. Those titles go back to the similarity order and are asked about again. Use it when a model turns out to choose badly.

### With the job

`order-next-from-here` (Jobs → **Global**) asks the [Text Generation](text-models.md) model, one short call per title, your household's most watched titles first. It is manual until you give it a schedule, and stops after 500 titles a run unless you change that in its schedule. With DeepSeek V4.1 Flash the trial paid about $0.0015 a title, so a library of 13,700 titles is roughly $20 once.

After the first pass, give it a daily schedule: a run then asks only about titles added since. A new title then takes its place on the pages of the few titles it is closest to, without asking about those again. A title is asked about again only when five newer ones have picked it.

If the model gives no usable answer, the title keeps what it had and is tried again after a week. Five failures in a row stop the run; that points to the provider rather than the titles, so they all stay due for the next run.

**Which model.** It needs to read about 6,000 tokens at once and have room to think: on OpenRouter, the job refuses one with a window under 16,000. It also refuses to start while OpenRouter's model list can't be read, because it could not keep the model's thinking short.

**A model on your own server** (Ollama, LM Studio, Unsloth Studio or any OpenAI-compatible address) is asked one title at a time and gets the candidates without their synopses, about 2,000 tokens, which fits the usual 4,096-token window. It only orders those, and is not asked for titles of its own. A small one may not be worth running: in the trial a 35B model did no better than the similarity order.

After a change of model, open a few pages you know before ordering the whole library. If they read badly, **Remove** that model's lists and try another.

### With an agent outside Aperture

The same questions can be answered in batches by an agent such as Claude Code, and imported. The job and the batches can take turns: each skips what the other has done.

1. Write the batches inside the container, 20 titles in each:

   ```
   docker exec aperture node /app/apps/api/dist/nextOrders.js export /tmp/next-orders --titles 200
   ```

2. Copy the folder out with `docker cp aperture:/tmp/next-orders .`. Each `batch-001.txt` holds its own instructions. Give one file to each agent, and have it write `batch-001.picks.json` beside it.
3. Copy the folder back with `docker cp next-orders/. aperture:/tmp/next-orders` and import it. The name after `--model` is what the console shows:

   ```
   docker exec aperture node /app/apps/api/dist/nextOrders.js import /tmp/next-orders --model claude-sonnet
   ```

Every candidate picked carries its number and its title, so a miscounted line is caught. The agent's own titles carry a name and a year; the import says how many of them your library holds. Batches without answers are left alone, and an answer never replaces a newer one. Use an empty folder for the next export, after importing this one, or it asks about the same titles again.

## What critics connect

The page's **What critics connect** list comes from the stored [title analyses](../features/title-analysis.md), with nothing to switch on. It needs two things: analyses, and the **Read Links from Analyses** job (`link-analysis-mentions`, under **Operations → Jobs → Global → Title Analysis**), which reads each analysis once for the films and series it names (see [Jobs](global-jobs.md)). Run that job after each batch of analyses, or put the two in a [job chain](job-chains.md); a title shows up here as soon as an analysis naming it has been read. Opening the page never calls a model.

## What Changed from "Related"

Title pages used to show two tabs here: **Related Movies / Series** and **Next from here**. In measurements on a real library, about 92% of Next from here's titles of the same media type were also in Related's list. Next from here also left out what the viewer had already seen, mixed in films and shows, and gave a reason for each title. So Related was folded into it. The multi-hop similarity graph is still on [Explore](../features/explore.md).

---

**Related:** [Next from here (user doc)](../features/next-from-here.md) · [Movie detail](../features/movie-detail.md) · [Series detail](../features/series-detail.md)
