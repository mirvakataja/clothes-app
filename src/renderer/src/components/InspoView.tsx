import { useMemo, useState } from 'react'
import type {
  ClothingItem,
  InspoMatchResult,
  InspoSuggestion,
  Outfit
} from '../../../shared/types'
import { defaultPlacements } from '../../../shared/placements'
import { itemImagePath, mediaUrl } from '../lib/media'
import { OutfitCanvas } from './OutfitCanvas'

interface Props {
  items: ClothingItem[]
  onOutfitSaved: (outfit: Outfit) => void
  onToast: (message: string) => void
}

function suggestionToDraft(
  suggestion: InspoSuggestion,
  inspoImagePath: string
): Outfit {
  const stamp = new Date().toISOString()
  return {
    id: '',
    name: suggestion.title,
    occasion: suggestion.occasion,
    vibe: suggestion.vibe,
    notes: `${suggestion.rationale}\n\nInspired by: ${inspoImagePath.split(/[\\/]/).pop() ?? 'inspo'}`,
    placements: defaultPlacements(suggestion.itemIds),
    thumbnailPath: null,
    createdAt: stamp,
    updatedAt: stamp
  }
}

export function InspoView({
  items,
  onOutfitSaved,
  onToast
}: Props): JSX.Element {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<InspoMatchResult | null>(null)
  const [editing, setEditing] = useState<Outfit | null | undefined>(undefined)
  const [savingId, setSavingId] = useState<string | null>(null)

  const itemMap = useMemo(() => {
    const map = new Map<string, ClothingItem>()
    for (const item of items) map.set(item.id, item)
    return map
  }, [items])

  async function runMatch(): Promise<void> {
    if (items.length < 2) {
      onToast('Add at least 2 wardrobe items first')
      return
    }

    const settings = await window.atelier.getSettings()
    if (!settings.openaiApiKey.trim()) {
      onToast('Add an OpenAI API key in Settings first')
      return
    }

    const path = await window.atelier.pickImage()
    if (!path) return

    setBusy(true)
    setResult(null)
    try {
      const next = await window.atelier.matchInspo(path)
      setResult(next)
      onToast(
        next.suggestions.length === 10
          ? '10 outfit ideas ready'
          : `${next.suggestions.length} outfit ideas ready`
      )
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Inspo match failed')
    } finally {
      setBusy(false)
    }
  }

  async function saveSuggestion(suggestion: InspoSuggestion): Promise<void> {
    if (!result) return
    setSavingId(suggestion.id)
    try {
      const draft = suggestionToDraft(suggestion, result.imagePath)
      const outfit = await window.atelier.createOutfit({
        name: draft.name,
        occasion: draft.occasion,
        vibe: draft.vibe,
        notes: draft.notes,
        placements: draft.placements
      })
      onOutfitSaved(outfit)
      onToast(`Saved “${outfit.name}”`)
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not save outfit')
    } finally {
      setSavingId(null)
    }
  }

  return (
    <section>
      <div className="page-header">
        <div>
          <h2>Inspo</h2>
          <p>
            Drop in a Pinterest outfit photo and get looks from your own wardrobe
            that match the vibe.
          </p>
        </div>
        <div className="actions">
          <button
            className="btn primary"
            disabled={busy}
            onClick={() => void runMatch()}
          >
            {busy ? 'Matching…' : result ? 'New inspo image' : 'Choose inspo image'}
          </button>
        </div>
      </div>

      {!result && !busy && (
        <div className="inspo-hero">
          <div className="inspo-hero-copy">
            <h3>Match the mood, not the SKU</h3>
            <p>
              Atelier reads color, silhouette, and aesthetic from your inspiration
              image, then composes up to 10 outfits using only pieces you already
              own.
            </p>
            <ul>
              <li>Works best with a full-body outfit screenshot</li>
              <li>Needs an OpenAI key in Settings</li>
              <li>Richer wardrobe = stronger suggestions</li>
            </ul>
            <button
              className="btn primary"
              onClick={() => void runMatch()}
              disabled={items.length < 2}
            >
              Choose inspo image
            </button>
          </div>
          <div className="inspo-hero-panel" aria-hidden="true">
            <span>inspiration</span>
            <strong>→</strong>
            <span>your wardrobe</span>
          </div>
        </div>
      )}

      {busy && (
        <div className="empty inspo-busy">
          Reading the inspiration and styling from your wardrobe…
        </div>
      )}

      {result && !busy && (
        <>
          <div className="inspo-profile">
            <div className="inspo-profile-image">
              <img src={mediaUrl(result.imagePath)} alt="Inspiration" />
            </div>
            <div>
              <h3>{result.profile.summary}</h3>
              <p className="meta">
                {result.profile.primaryVibe} · {result.profile.occasion}
                {result.profile.silhouette ? ` · ${result.profile.silhouette}` : ''}
              </p>
              <div className="inspo-chips">
                {result.profile.colors.map((color) => (
                  <span key={`c-${color}`}>{color}</span>
                ))}
                {result.profile.aesthetics.map((aesthetic) => (
                  <span key={`a-${aesthetic}`}>{aesthetic}</span>
                ))}
                {result.profile.vibes.map((vibe) => (
                  <span key={`v-${vibe}`}>{vibe}</span>
                ))}
              </div>
            </div>
          </div>

          <div className="inspo-grid">
            {result.suggestions.map((suggestion, index) => {
              const pieces = suggestion.itemIds
                .map((id) => itemMap.get(id))
                .filter(Boolean) as ClothingItem[]
              return (
                <article key={suggestion.id} className="inspo-card">
                  <div className="inspo-card-top">
                    <div>
                      <div className="meta">Look {index + 1}</div>
                      <h3>{suggestion.title}</h3>
                    </div>
                    <div className="inspo-score">{suggestion.matchScore}</div>
                  </div>
                  <p className="inspo-rationale">{suggestion.rationale}</p>
                  <div className="meta">
                    {suggestion.vibe} · {suggestion.occasion}
                  </div>
                  <div className="inspo-pieces">
                    {pieces.map((item) => (
                      <div key={item.id} className="inspo-piece" title={item.name}>
                        <img src={mediaUrl(itemImagePath(item))} alt={item.name} />
                      </div>
                    ))}
                  </div>
                  <div className="actions">
                    <button
                      className="btn ghost"
                      onClick={() =>
                        setEditing(
                          suggestionToDraft(suggestion, result.imagePath)
                        )
                      }
                    >
                      Open on canvas
                    </button>
                    <button
                      className="btn primary"
                      disabled={savingId === suggestion.id}
                      onClick={() => void saveSuggestion(suggestion)}
                    >
                      {savingId === suggestion.id ? 'Saving…' : 'Save outfit'}
                    </button>
                  </div>
                </article>
              )
            })}
          </div>
        </>
      )}

      {editing !== undefined && (
        <OutfitCanvas
          items={items}
          initial={editing}
          onClose={() => setEditing(undefined)}
          onToast={onToast}
          onSaved={(outfit) => {
            onOutfitSaved(outfit)
            setEditing(undefined)
          }}
        />
      )}
    </section>
  )
}
