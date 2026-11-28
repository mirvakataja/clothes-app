import { readFile } from 'fs/promises'
import { extname } from 'path'
import {
  CATEGORIES,
  OCCASIONS,
  VIBES,
  type ClothingItem,
  type InspoMatchResult,
  type InspoProfile,
  type InspoSuggestion,
  type Occasion,
  type Vibe
} from '../shared/types'

function mimeForPath(filePath: string): string {
  switch (extname(filePath).toLowerCase()) {
    case '.png':
      return 'image/png'
    case '.webp':
      return 'image/webp'
    case '.gif':
      return 'image/gif'
    default:
      return 'image/jpeg'
  }
}

function asStringArray(value: unknown, max = 8): string[] {
  if (!Array.isArray(value)) return []
  return value
    .map((entry) => String(entry).trim())
    .filter(Boolean)
    .slice(0, max)
}

function asVibe(value: unknown): Vibe {
  const text = String(value ?? '')
  return (VIBES as readonly string[]).includes(text) ? (text as Vibe) : 'Other'
}

function asOccasion(value: unknown): Occasion {
  const text = String(value ?? '')
  return (OCCASIONS as readonly string[]).includes(text)
    ? (text as Occasion)
    : 'Other'
}

async function openaiJson(
  apiKey: string,
  body: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  })

  if (!response.ok) {
    let detail = response.statusText
    try {
      const errJson = (await response.json()) as {
        error?: { message?: string }
      }
      detail = errJson.error?.message || detail
    } catch {
      // keep status text
    }
    throw new Error(`Inspo matching failed: ${detail}`)
  }

  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>
  }
  const raw = payload.choices?.[0]?.message?.content
  if (!raw) throw new Error('Inspo matching returned an empty response.')

  try {
    return JSON.parse(raw) as Record<string, unknown>
  } catch {
    throw new Error('Inspo matching returned invalid JSON.')
  }
}

function wardrobeCatalog(items: ClothingItem[]): Array<Record<string, unknown>> {
  return items.map((item) => ({
    id: item.id,
    name: item.name,
    category: item.category,
    colors: item.colors,
    brand: item.brand || undefined,
    tags: item.tags,
    notes: item.notes ? item.notes.slice(0, 120) : undefined
  }))
}

function parseProfile(parsed: Record<string, unknown>): InspoProfile {
  const categories = asStringArray(parsed.categories).filter((c) =>
    (CATEGORIES as readonly string[]).includes(c)
  ) as InspoProfile['categories']

  return {
    summary: String(parsed.summary ?? '').trim() || 'Outfit inspiration',
    vibes: asStringArray(parsed.vibes, 4),
    colors: asStringArray(parsed.colors, 6),
    aesthetics: asStringArray(parsed.aesthetics, 6),
    occasion: asOccasion(parsed.occasion),
    primaryVibe: asVibe(parsed.primaryVibe),
    categories: categories.length ? categories : ['Top', 'Bottom', 'Shoes'],
    silhouette: String(parsed.silhouette ?? '').trim(),
    keywords: asStringArray(parsed.keywords, 10)
  }
}

function parseSuggestions(
  parsed: Record<string, unknown>,
  itemIds: Set<string>,
  fallbackProfile: InspoProfile
): InspoSuggestion[] {
  const rawList = Array.isArray(parsed.outfits) ? parsed.outfits : []
  const suggestions: InspoSuggestion[] = []
  const seenFingerprints = new Set<string>()

  for (const entry of rawList) {
    if (!entry || typeof entry !== 'object') continue
    const row = entry as Record<string, unknown>
    const ids = asStringArray(row.itemIds, 8).filter((id) => itemIds.has(id))
    if (ids.length < 2) continue

    const fingerprint = ids.slice().sort().join('|')
    if (seenFingerprints.has(fingerprint)) continue
    seenFingerprints.add(fingerprint)

    const scoreRaw = Number(row.matchScore)
    const matchScore = Number.isFinite(scoreRaw)
      ? Math.max(0, Math.min(100, Math.round(scoreRaw)))
      : 70

    suggestions.push({
      id: `inspo-${suggestions.length + 1}`,
      title:
        String(row.title ?? '').trim() ||
        `Look ${suggestions.length + 1}`,
      occasion: asOccasion(row.occasion ?? fallbackProfile.occasion),
      vibe: asVibe(row.vibe ?? fallbackProfile.primaryVibe),
      rationale:
        String(row.rationale ?? '').trim() ||
        'Matches the inspiration palette and mood.',
      matchScore,
      itemIds: ids
    })

    if (suggestions.length >= 10) break
  }

  return suggestions
}

/** Local fallback if the model returns too few valid outfits. */
function fallbackSuggestions(
  items: ClothingItem[],
  profile: InspoProfile,
  existing: InspoSuggestion[]
): InspoSuggestion[] {
  if (existing.length >= 10 || items.length < 2) return existing

  const byCategory = new Map<string, ClothingItem[]>()
  for (const item of items) {
    const list = byCategory.get(item.category) ?? []
    list.push(item)
    byCategory.set(item.category, list)
  }

  const colorSet = new Set(profile.colors.map((c) => c.toLowerCase()))
  const scoreItem = (item: ClothingItem): number => {
    let score = 0
    for (const color of item.colors) {
      if (colorSet.has(color.toLowerCase())) score += 3
    }
    for (const tag of item.tags) {
      if (profile.keywords.some((k) => tag.toLowerCase().includes(k.toLowerCase()))) {
        score += 2
      }
      if (profile.aesthetics.some((a) => tag.toLowerCase().includes(a.toLowerCase()))) {
        score += 2
      }
    }
    if (profile.categories.includes(item.category)) score += 1
    return score
  }

  const tops = (byCategory.get('Top') ?? []).sort((a, b) => scoreItem(b) - scoreItem(a))
  const bottoms = (byCategory.get('Bottom') ?? []).sort(
    (a, b) => scoreItem(b) - scoreItem(a)
  )
  const dresses = (byCategory.get('Dress') ?? []).sort(
    (a, b) => scoreItem(b) - scoreItem(a)
  )
  const shoes = (byCategory.get('Shoes') ?? []).sort(
    (a, b) => scoreItem(b) - scoreItem(a)
  )
  const outer = (byCategory.get('Outerwear') ?? []).sort(
    (a, b) => scoreItem(b) - scoreItem(a)
  )
  const extras = [
    ...(byCategory.get('Bag') ?? []),
    ...(byCategory.get('Accessory') ?? [])
  ].sort((a, b) => scoreItem(b) - scoreItem(a))

  const seen = new Set(
    existing.map((s) => s.itemIds.slice().sort().join('|'))
  )
  const next = existing.slice()

  const push = (ids: string[], title: string): void => {
    if (next.length >= 10) return
    const unique = Array.from(new Set(ids.filter(Boolean)))
    if (unique.length < 2) return
    const fingerprint = unique.slice().sort().join('|')
    if (seen.has(fingerprint)) return
    seen.add(fingerprint)
    next.push({
      id: `inspo-${next.length + 1}`,
      title,
      occasion: profile.occasion,
      vibe: profile.primaryVibe,
      rationale: `Built from your wardrobe to echo ${profile.summary.toLowerCase()}.`,
      matchScore: Math.max(55, 80 - next.length * 2),
      itemIds: unique
    })
  }

  for (let i = 0; i < 10 && next.length < 10; i++) {
    if (dresses[i]) {
      const ids = [dresses[i].id]
      if (shoes[i % Math.max(shoes.length, 1)]) {
        ids.push(shoes[i % Math.max(shoes.length, 1)]!.id)
      }
      if (extras[i % Math.max(extras.length, 1)]) {
        ids.push(extras[i % Math.max(extras.length, 1)]!.id)
      }
      push(ids, `Dress look ${i + 1}`)
    }
    if (tops[i] && bottoms[i % Math.max(bottoms.length, 1)]) {
      const ids = [tops[i].id, bottoms[i % Math.max(bottoms.length, 1)]!.id]
      if (shoes[(i + 1) % Math.max(shoes.length, 1)]) {
        ids.push(shoes[(i + 1) % Math.max(shoes.length, 1)]!.id)
      }
      if (i % 2 === 0 && outer[i % Math.max(outer.length, 1)]) {
        ids.push(outer[i % Math.max(outer.length, 1)]!.id)
      }
      if (extras[(i + 2) % Math.max(extras.length, 1)]) {
        ids.push(extras[(i + 2) % Math.max(extras.length, 1)]!.id)
      }
      push(ids, `Layered look ${i + 1}`)
    }
  }

  // Last resort: pair highest-scoring items
  if (next.length < 10) {
    const ranked = items.slice().sort((a, b) => scoreItem(b) - scoreItem(a))
    for (let i = 0; i < ranked.length - 1 && next.length < 10; i++) {
      push(
        [ranked[i].id, ranked[i + 1].id],
        `Palette pair ${next.length + 1}`
      )
    }
  }

  return next.slice(0, 10)
}

export async function matchInspoToWardrobe(
  apiKey: string,
  imagePath: string,
  items: ClothingItem[]
): Promise<InspoMatchResult> {
  if (!apiKey.trim()) {
    throw new Error('Add an OpenAI API key in Settings before using Inspo match.')
  }
  if (items.length < 2) {
    throw new Error('Add at least 2 wardrobe items before matching inspiration.')
  }

  const bytes = await readFile(imagePath)
  const dataUrl = `data:${mimeForPath(imagePath)};base64,${bytes.toString('base64')}`
  const catalog = wardrobeCatalog(items)
  const idSet = new Set(items.map((item) => item.id))

  const parsed = await openaiJson(apiKey, {
    model: 'gpt-4o-mini',
    temperature: 0.55,
    response_format: { type: 'json_object' },
    messages: [
      {
        role: 'system',
        content: `You are a personal stylist for a wardrobe app.
Given an inspiration outfit image and the user's wardrobe inventory, return JSON:
{
  "profile": {
    "summary": "one sentence describing the inspo look",
    "vibes": ["up to 4 vibe words"],
    "colors": ["dominant colors"],
    "aesthetics": ["e.g. quiet luxury, coastal, y2k"],
    "occasion": one of ${OCCASIONS.join(' | ')},
    "primaryVibe": one of ${VIBES.join(' | ')},
    "categories": ["garment categories present, from ${CATEGORIES.join(', ')}"],
    "silhouette": "short silhouette note",
    "keywords": ["style keywords"]
  },
  "outfits": [
    {
      "title": "short outfit name",
      "occasion": one of ${OCCASIONS.join(' | ')},
      "vibe": one of ${VIBES.join(' | ')},
      "rationale": "1 sentence why it matches the inspo",
      "matchScore": 0-100,
      "itemIds": ["wardrobe item ids only"]
    }
  ]
}
Rules:
- Propose up to 10 distinct outfits.
- ONLY use item ids from the provided wardrobe.
- Prefer complete looks (top+bottom or dress, plus shoes/outer/accessory when available).
- Vary combinations; do not repeat the same set of items.
- Match vibe, color story, and aesthetic — not pixel-perfect copies.
- If the wardrobe is limited, still return as many strong options as possible.`
      },
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text: `Inspiration image attached. Wardrobe inventory JSON:\n${JSON.stringify(catalog)}`
          },
          {
            type: 'image_url',
            image_url: { url: dataUrl, detail: 'low' }
          }
        ]
      }
    ]
  })

  const profileRaw =
    parsed.profile && typeof parsed.profile === 'object'
      ? (parsed.profile as Record<string, unknown>)
      : parsed
  const profile = parseProfile(profileRaw)
  let suggestions = parseSuggestions(parsed, idSet, profile)
  suggestions = fallbackSuggestions(items, profile, suggestions)

  if (!suggestions.length) {
    throw new Error(
      'Could not build matching outfits from your wardrobe. Add more variety and try again.'
    )
  }

  return {
    imagePath,
    profile,
    suggestions
  }
}
