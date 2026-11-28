import type { CanvasPlacement } from './types'

/** Stack pieces on the moodboard with light offsets. */
export function defaultPlacements(itemIds: string[]): CanvasPlacement[] {
  return itemIds.map((itemId, index) => ({
    itemId,
    x: 100 + (index % 4) * 36,
    y: 70 + index * 48,
    scaleX: 0.42,
    scaleY: 0.42,
    rotation: 0,
    zIndex: index + 1
  }))
}
