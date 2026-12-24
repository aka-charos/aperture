# Text Generation Models

Configure which AI model writes recommendation explanations, taste profiles, and playlist text.

## Where It Lives

Admin console → **AI models** → **Providers & roles** → the **Text Generation** card (`/admin/ai/roles`).

## What Uses This Role

- **Recommendation explanations** — the "Why Aperture picked this for you" notes (see [AI Explanations](ai-explanations.md))
- **Taste profiles** — the "Analyze Watch History" prose and profile building (`rebuild-taste-profiles` job)
- **Playlist/collection text** — AI-generated names, descriptions, and per-item reasons
- **Next from here's order** (`order-next-from-here`): which of a title's nearest neighbours really feel like it, one short call per title at the **low** reasoning level where the model offers one ([Next from here](next-from-here.md#ordering-by-a-language-model))
- A separate **Title Analysis** role exists for the detail-page essays — point it at a different model if you want essays on a separate budget
- **Analysis links**, the reading of each essay for the films, series and people it names (`link-analysis-mentions`), runs on this model only while its own **Analysis links** role is unset, and then at the lowest reasoning level the model offers, never the level set here. Give it its own card to read on a cheaper model ([AI providers](ai-providers.md#the-seven-roles))

## Batch Behaviour

Explanations are generated as **batches of 10 in one call**. The token budget depends on the provider tier:

| Provider tier | Batch size | Max tokens per call |
|---------------|-----------|---------------------|
| Large-context (OpenAI, Anthropic, Google, Deepseek, OpenRouter, Z.AI) | 10 | **16,000** |
| Groq | 5 | 1,500 |
| Ollama | 3 | 1,000 |

The large-context ceiling is deliberately generous: reasoning models spend part of the budget on their own scratchpad, and `maxTokens` is a cap, not a reservation. A response that isn't valid JSON is **salvaged entry-by-entry** rather than retried wholesale; responses cut off by the length limit are logged (`finishReason: length`) in the job logs.

## Costs

Two surfaces, deliberately separate:

- **Cost estimate** (`/admin/ai/estimate`) — projects per-run cost from the current config
- **AI Spend** (`/admin/ai/spend`) — measured reality (metered for OpenRouter and Z.AI)

Model-specific price tables are not maintained in this doc — the estimator reads the live catalogs, and unknown pricing is shown as unknown.

## Job Entry Points

- Explanations generate during `generate-movie/series-recommendations`
- **`refresh-recommendation-explanations`** — re-runs explanations *without* re-scoring; cancellable, manual

---

**Related:** [AI providers](ai-providers.md) · [AI explanations](ai-explanations.md) · [Algorithm tuning](algorithm-tuning.md)
