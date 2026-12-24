/** Pi Roam: a token as `rgba()`. ECharts and MapLibre parse only the older notations, and Pi's colors are in `oklch()`. */
export function plainColor(value: string): string {
  if (!/^(oklch|oklab|lab|lch|color|color-mix)\(/.test(value)) return value
  const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  if (context === null) return value
  context.fillStyle = value
  context.fillRect(0, 0, 1, 1)
  const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data
  return `rgba(${red}, ${green}, ${blue}, ${Math.round((alpha ?? 255) / 2.55) / 100})`
}
