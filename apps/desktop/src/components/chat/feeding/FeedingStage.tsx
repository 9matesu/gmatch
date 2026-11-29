"use client";

import { CHROME, classes } from '../../../ui/styles'

/** One framed picture stage, shared by both sides of the challenge. The height
 *  cap keeps the primary action inside the fixed balloon; the picture is always
 *  object-contain (whole, letterboxed — never cropped or expanded). */
export function FeedingStage({ children }: { children: React.ReactNode }) {
  return (
    <div className={classes(
      'relative aspect-[4/3] min-h-0 max-h-[min(14rem,34dvh)] w-full shrink overflow-hidden',
      CHROME.tile, 'bg-surface-canvas',
    )}>
      {children}
    </div>
  )
}
