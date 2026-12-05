"use client";

import { useState, type ReactNode } from "react";

export interface TipState {
  /** Position in the SVG viewBox. */
  x: number;
  y: number;
  content: ReactNode;
}

/** Hover state for an SVG chart drawn in a fixed viewBox and scaled responsively. */
export function useTooltip() {
  const [tip, setTip] = useState<TipState | null>(null);
  return { tip, show: setTip, hide: () => setTip(null) };
}

export function Tooltip({ tip, width, height }: { tip: TipState | null; width: number; height: number }) {
  if (!tip) return null;
  return (
    <div className="tooltip" role="status" style={{ left: `${(tip.x / width) * 100}%`, top: `${(tip.y / height) * 100}%` }}>
      {tip.content}
    </div>
  );
}
