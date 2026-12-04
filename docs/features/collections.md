# Collections

**Collections** (sidebar) builds **Emby/Jellyfin collections** — the box-set-style groupings that appear in your library for **everyone** to see. For something only you can see, build a [Playlist](playlists.md) instead.

Both features share the same editor and workflow; the difference is where the result lands and who can see it:

| | [Playlists](playlists.md) | Collections |
|---|---|---|
| Created in your media server as | A playlist | A collection (box set) |
| Visible to | Only you | Everyone with access to the library |
| Managed from | The Playlists page | The Collections page |

Access to the Collections page is granted by your administrator (it's available to admins by default, and can be enabled per user).

---

## Building one

1. **Describe it** — pick genre filters, write a free-text brief (e.g. *"slow-burn 70s paranoia thrillers"*), optionally add **seed titles** that steer the result, and choose movies, TV shows, or both. **Explain each pick** (on by default) has an AI model write one line on why each title fits; turn it off for quicker previews without them. **Web search** (on by default) looks on the web, through Google search and fastCRW, for titles that fit your description and preferences and keeps the ones your library has; **List size** sets the fewest and most titles (default 20–40), web finds first, library picks filling the rest, included seeds on top. AI buttons can generate the brief, the name, and the description for you; when there's already text in the box, the sparkle button offers **"Build on what I wrote"** instead of starting fresh.
2. **Preview** — nothing has been written to your media server yet. Building it can take a minute or two; you can close it meanwhile, and the card shows **Preview ready** when it's done. Each proposed title carries an AI-written one-line reason for why it fits, and web finds a **Web** badge; remove anything you don't want. **Use as a seed** (the sprout button) makes a pick a seed, and **Regenerate** builds a new list steered by it. If fewer titles turned up than your minimum, the preview says so.
3. **Approve** — exactly the set you approved is pushed to the media server as a collection.

---

## Day-to-day

- **Refresh** re-runs generation through the same preview — you approve before anything on the server changes.
- **Editing the description** only updates the collection's overview text on the server; it never rewrites the item list.
- **Renaming** a collection builds the new box set but does not find and remove the one under the old name — delete the old one from your media server if it lingers.
- **Deleting** the collection in Aperture also removes the server-side collection.
- **Your home screen** — on Emby, a collection you made can also be shown as a row on **your own** home screen (**Also show it on my Emby home screen**), when your admin has playlist rows switched on. See [Emby Home Screen](user-settings/home-screen.md).

Both features are powered by the same pipeline (Aperture's *channels*); the only difference is the output type and its visibility.
