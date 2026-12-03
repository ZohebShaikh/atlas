import { useEffect, useMemo, useRef } from "react";
import { Typography } from "@mui/material";

/**
 * Draws a numeric payload as a greyscale image scaled to its own range. Leading dimensions of
 * length 1 are dropped, so a `[1, ny, nx]` frame patch shows as an image.
 */
export function ArrayPreview({ payload }: { payload: unknown }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const grid = useMemo(() => toGrid(payload), [payload]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context || !grid) return;
    const rows = grid.length;
    const cols = grid[0].length;
    canvas.width = cols;
    canvas.height = rows;
    let min = Infinity;
    let max = -Infinity;
    for (const row of grid)
      for (const value of row) {
        if (value < min) min = value;
        if (value > max) max = value;
      }
    const span = max - min || 1;
    const image = context.createImageData(cols, rows);
    grid.forEach((row, y) =>
      row.forEach((value, x) => {
        const level = Math.round(((value - min) / span) * 255);
        const i = (y * cols + x) * 4;
        image.data[i] = image.data[i + 1] = image.data[i + 2] = level;
        image.data[i + 3] = 255;
      }),
    );
    context.putImageData(image, 0, 0);
  }, [grid]);

  if (!grid) {
    return (
      <Typography variant="caption" color="text.secondary">
        No preview: not a 1-D or 2-D array of numbers.
      </Typography>
    );
  }
  const scale = Math.min(384 / grid[0].length, 192 / grid.length, 12);
  return (
    <canvas
      ref={canvasRef}
      data-testid="array-preview"
      style={{
        width: Math.max(1, grid[0].length * scale),
        height: Math.max(1, grid.length * scale),
        imageRendering: "pixelated",
        background: "black",
        borderRadius: 4,
      }}
    />
  );
}

export function toGrid(payload: unknown): number[][] | null {
  let value = payload;
  // Squeeze leading length-1 dimensions, e.g. [1, 16, 16] -> [16, 16]
  while (Array.isArray(value) && value.length === 1 && Array.isArray(value[0]))
    value = value[0];
  if (!Array.isArray(value) || value.length === 0) return null;
  const rows = Array.isArray(value[0]) ? (value as unknown[][]) : [value];
  const width = rows[0].length;
  if (width === 0) return null;
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== width) return null;
    if (!row.every((v) => typeof v === "number")) return null;
  }
  return rows as number[][];
}
