/**
 * Pinning a language role to ONE OpenRouter upstream — `provider.only` with
 * fallbacks off — so every request the role makes is served by the endpoint the
 * operator chose (a price, a quantization, a data policy), never by whichever
 * upstream OpenRouter's balancing picks. Pure; pinned by `upstreamPin.test.ts`.
 *
 * The embeddings role has its own pin (`embeddingProviderOnly`), which is part
 * of the embedding SET identity and takes a base slug; this one is a routing
 * choice for text, and takes an endpoint TAG as the model's endpoints listing
 * names it (`wafer/nvfp4`, `deepinfra`), which OpenRouter's `provider.only`
 * accepts for chat completions.
 *
 * Sent on the MODEL INSTANCE (`extraBody`), beside the service tier, so every
 * call a role makes carries it with no call site to forget — and to the role's
 * primary model only: a fallback model exists for the moment the primary's
 * route failed, and pinning it to the primary's upstream would repeat that.
 */
import { endpointTier, type EndpointTier, type ServiceTierFacts } from './serviceTier.js'

/** One upstream a model can be pinned to. */
export interface UpstreamOption {
  /** What `provider.only` takes, e.g. `wafer/nvfp4`. */
  tag: string
  /** Display name, e.g. "Wafer". Null when the listing omits it. */
  providerName: string | null
  /** The capacity tier this endpoint serves (`flex` only on a flex endpoint). */
  tier: EndpointTier
}

/**
 * Every endpoint the listing names, once each, in its order. Null when the
 * listing could not be read (unknown), never an empty list (a model with no
 * endpoints).
 */
export function upstreamOptionsFor(facts: ServiceTierFacts | null | undefined): UpstreamOption[] | null {
  if (facts == null) return null
  const seen = new Set<string>()
  const options: UpstreamOption[] = []
  for (const endpoint of facts.endpoints) {
    const tag = endpoint.tag.trim()
    if (!tag || seen.has(tag)) continue
    seen.add(tag)
    options.push({ tag, providerName: endpoint.providerName, tier: endpoint.tier })
  }
  return options
}

/**
 * The pin a role's stored config sends, or undefined. Only on OpenRouter, only
 * for a language role (`languageRole`: the roles that build their model with
 * model-level settings), only when non-blank.
 */
export function resolveUpstreamPin(
  config: { provider: string; providerOnly?: unknown } | null | undefined,
  languageRole: boolean
): string | undefined {
  if (!config || config.provider !== 'openrouter' || !languageRole) return undefined
  const raw = config.providerOnly
  if (typeof raw !== 'string') return undefined
  const pin = raw.trim()
  return pin ? pin : undefined
}

/**
 * Why a pin cannot be stored for this model, or null. An UNREAD listing
 * accepts it (refusing would block a save on OpenRouter's outage, and a wrong
 * tag fails loudly on the first call rather than billing anything); a listing
 * that was read and does not name it is refused, since every call would be
 * answered "No allowed providers are available".
 *
 * With the flex tier on, the pin must BE a flex endpoint: `service_tier: flex`
 * is served only by flex endpoints, and `provider.only` with fallbacks off
 * leaves OpenRouter nowhere else to go, so a default-tier pin answers every
 * call with a refusal. The tier is read off the listing, or off the tag itself
 * when the listing is unread (`endpointTier`, the same reading).
 */
export function upstreamPinProblem(
  pin: string,
  model: string,
  options: readonly UpstreamOption[] | null,
  flex = false
): string | null {
  const listed = options?.find((option) => option.tag === pin)
  if (options != null && !listed) {
    const tags = options.map((option) => option.tag)
    return tags.length > 0
      ? `${model} has no "${pin}" endpoint on OpenRouter. Choose one it lists: ${tags.join(', ')}.`
      : `${model} lists no endpoints on OpenRouter to pin.`
  }
  if (flex && (listed?.tier ?? endpointTier(pin)) !== 'flex') {
    const flexTags = (options ?? []).filter((option) => option.tier === 'flex').map((option) => option.tag)
    return flexTags.length > 0
      ? `"${pin}" is not a flex endpoint, so every flex request pinned to it would be refused. Pin a flex endpoint (${flexTags.join(', ')}), or leave the tier on Default.`
      : `"${pin}" is not a flex endpoint, so every flex request pinned to it would be refused. Leave the tier on Default, or the upstream on Any.`
  }
  return null
}

/** What a pin adds to a model's request body. */
export function upstreamPinBody(pin: string): { provider: { only: string[]; allow_fallbacks: false } } {
  return { provider: { only: [pin], allow_fallbacks: false } }
}
