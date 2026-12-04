import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { synopsisNeedsRefresh } from './tasteSynopsisRefresh.js'
import { TASTE_SYNOPSIS_PROMPT_VERSION } from './tasteSynopsisPrompt.js'
import { identityUpsertSql } from './tasteSynopsisStream.js'

const OLD = new Date('2026-01-01T00:00:00Z')
const NEW = new Date('2026-02-01T00:00:00Z')

/** Written by the prompt this image ships, so only the profile rules decide. */
const CURRENT = {
  synopsisVersion: TASTE_SYNOPSIS_PROMPT_VERSION,
  currentVersion: TASTE_SYNOPSIS_PROMPT_VERSION,
}

describe('synopsisNeedsRefresh', () => {
  it('writes when there is no synopsis at all', () => {
    assert.equal(
      synopsisNeedsRefresh({
        synopsis: null,
        synopsisUpdatedAt: null,
        profileUpdatedAt: NEW,
        ...CURRENT,
      }),
      true
    )
  })

  it('treats an empty string as missing, agreeing with getTasteSynopsis', () => {
    // getTasteSynopsis reads '' as "never generated" and the card offers
    // Generate for it, so calling it current here would leave that button
    // permanently unanswered.
    for (const synopsis of ['', '   ', '\n']) {
      assert.equal(
        synopsisNeedsRefresh({
          synopsis,
          synopsisUpdatedAt: OLD,
          profileUpdatedAt: OLD,
          ...CURRENT,
        }),
        true,
        `expected ${JSON.stringify(synopsis)} to count as missing`
      )
    }
  })

  it('rewrites when the profile was rebuilt after the synopsis was written', () => {
    assert.equal(
      synopsisNeedsRefresh({
        synopsis: 'You pick crime films at twice the library rate.',
        synopsisUpdatedAt: OLD,
        profileUpdatedAt: NEW,
        ...CURRENT,
      }),
      true
    )
  })

  it('leaves an unchanged profile alone', () => {
    assert.equal(
      synopsisNeedsRefresh({
        synopsis: 'You pick crime films at twice the library rate.',
        synopsisUpdatedAt: NEW,
        profileUpdatedAt: OLD,
        ...CURRENT,
      }),
      false
    )
  })

  it('does not rewrite on an exact tie', () => {
    // The synopsis is written after the rebuild that prompted it, so equal
    // stamps mean "this text already describes that profile". Rewriting on a
    // tie would re-pay on every run for a profile nobody rebuilt.
    const same = new Date('2026-03-03T12:00:00Z')
    assert.equal(
      synopsisNeedsRefresh({
        synopsis: 'text',
        synopsisUpdatedAt: same,
        profileUpdatedAt: same,
        ...CURRENT,
      }),
      false
    )
  })

  it('does not treat a never-auto-built profile as stale', () => {
    // A locked profile has no auto_updated_at. There is nothing for the stored
    // text to be out of date with respect to, so this must not become a call
    // made on every run forever.
    assert.equal(
      synopsisNeedsRefresh({
        synopsis: 'text',
        synopsisUpdatedAt: OLD,
        profileUpdatedAt: null,
        ...CURRENT,
      }),
      false
    )
  })

  it('rewrites text that carries no stamp of its own', () => {
    // Cannot be shown to be current, and the asymmetry favours one call over an
    // identity that may describe a centroid that has since moved.
    assert.equal(
      synopsisNeedsRefresh({
        synopsis: 'text',
        synopsisUpdatedAt: null,
        profileUpdatedAt: NEW,
        ...CURRENT,
      }),
      true
    )
  })

  it('missing beats every other rule', () => {
    // Ordering matters: an absent synopsis with an unbuilt profile must still
    // be written, or a locked-profile user can never get one.
    assert.equal(
      synopsisNeedsRefresh({
        synopsis: null,
        synopsisUpdatedAt: null,
        profileUpdatedAt: null,
        ...CURRENT,
      }),
      true
    )
  })

  it('rewrites text from before versions were stored, even on an unchanged profile', () => {
    // Every identity written before 0176 came from the lookup-table prompt
    // (F-129). Its profile has not moved, so the profile rules alone would keep
    // it for up to a month -- and forever on a locked profile.
    for (const profileUpdatedAt of [OLD, null]) {
      assert.equal(
        synopsisNeedsRefresh({
          synopsis: 'You are an Eclectic Explorer.',
          synopsisUpdatedAt: NEW,
          profileUpdatedAt,
          synopsisVersion: null,
          currentVersion: TASTE_SYNOPSIS_PROMPT_VERSION,
        }),
        true
      )
    }
  })

  it('rewrites text from an older prompt version', () => {
    assert.equal(
      synopsisNeedsRefresh({
        synopsis: 'text',
        synopsisUpdatedAt: NEW,
        profileUpdatedAt: OLD,
        synopsisVersion: TASTE_SYNOPSIS_PROMPT_VERSION - 1,
        currentVersion: TASTE_SYNOPSIS_PROMPT_VERSION,
      }),
      true
    )
  })

  it('leaves text from a newer prompt alone, so a rollback does not rewrite it', () => {
    assert.equal(
      synopsisNeedsRefresh({
        synopsis: 'text',
        synopsisUpdatedAt: NEW,
        profileUpdatedAt: OLD,
        synopsisVersion: TASTE_SYNOPSIS_PROMPT_VERSION + 1,
        currentVersion: TASTE_SYNOPSIS_PROMPT_VERSION,
      }),
      false
    )
  })
})

describe('identityUpsertSql', () => {
  // The refresh runs inside every recommendation run. A write that changes
  // nothing still fires the BEFORE UPDATE trigger on user_preferences, and the
  // activity gate then regenerates the viewer's next movie and series run: a
  // provider that kept failing rewrote the same fallback on every run (F-156).
  for (const column of ['taste_synopsis', 'series_taste_synopsis'] as const) {
    const sql = identityUpsertSql(column).replace(/\s+/g, ' ')

    it(`${column}: an update that changes nothing is skipped, not rewritten`, () => {
      assert.match(
        sql,
        new RegExp(
          `DO UPDATE SET .* WHERE \\(user_preferences\\.${column}, user_preferences\\.${column}_version\\) ` +
            `IS DISTINCT FROM \\(EXCLUDED\\.${column}, EXCLUDED\\.${column}_version\\)$`
        )
      )
    })

    it(`${column}: the guard compares the text and version, never the stamp`, () => {
      // The stamp is NOW() on every call, so comparing it would let every
      // repeat through; the text and version are what a reader sees.
      const guard = sql.slice(sql.indexOf(' WHERE '))
      assert.doesNotMatch(guard, /_updated_at/)
      for (const set of [column, `${column}_updated_at`, `${column}_version`]) {
        assert.match(sql, new RegExp(`\\b${set} = EXCLUDED\\.${set}\\b`))
      }
    })
  }
})
