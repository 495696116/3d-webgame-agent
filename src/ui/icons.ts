const paths: Record<string, string> = {
  cube: '<path d="m12 2 9 5v10l-9 5-9-5V7Zm0 10 9-5m-9 5L3 7m9 5v10"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5m-18 4 9 5 9-5"/>',
  terminal: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m6 9 3 3-3 3m6 0h4"/>',
  cpu: '<rect x="5" y="5" width="14" height="14" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3"/>',
  box: '<path d="m12 2 9 5v10l-9 5-9-5V7Zm0 10 9-5m-9 5L3 7m9 5v10"/>',
  play: '<path d="m7 4 13 8-13 8V4Z"/>',
  pause: '<path d="M8 5v14m8-14v14"/>',
  step: '<path d="m5 5 10 7-10 7V5Zm13 0v14"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/>',
  camera: '<path d="m7 6 2-3h6l2 3h4v14H3V6h4Z"/><circle cx="12" cy="12" r="3.5"/>',
  scan: '<path d="M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5m2-4h14"/>',
  grid: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18m6-18v18M3 9h18m-18 6h18"/>',
  bone: '<path d="m6 13 7-7m-3 12 8-8M4 12a3 3 0 0 0-1 5l4 4a3 3 0 0 0 5-2m0-14a3 3 0 0 1 5-2l4 4a3 3 0 0 1-2 5"/>',
  network:
    '<rect x="9" y="3" width="6" height="5" rx="1"/><rect x="2" y="16" width="6" height="5" rx="1"/><rect x="16" y="16" width="6" height="5" rx="1"/><path d="M12 8v4H5v4m7-4h7v4"/>',
  game: '<path d="M6 7h12q3 1 4 10 0 4-4 2l-3-3H9l-3 3q-4 2-4-2 1-9 4-10Z"/><path d="M7 9v5m-2-2.5h4m7-1h.1m2 2h.1"/>',
  split: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>',
  chevron: '<path d="m8 10 4 4 4-4"/>',
  arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  code: '<path d="m8 7-5 5 5 5m8-10 5 5-5 5m-3-13-2 16"/>',
  pulse: '<path d="M2 12h5l3-8 4 16 3-8h5"/>',
  bolt: '<path d="m13 2-8 12h6l-1 8 9-13h-6l1-7Z"/>',
  film: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M7 4v16M17 4v16M2 9h5m-5 5h5m10-5h5m-5 5h5"/>',
  file: '<path d="M5 2h9l5 5v15H5Zm9 0v6h5m-10 5h6m-6 4h5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 5v7l4 2"/>',
  refresh: '<path d="M4 10a8 8 0 1 1 1 7m-2-5 1-6 5 2"/>',
  expand: '<path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5"/>',
  close: '<path d="m5 5 14 14M19 5 5 19"/>',
  wrench: '<path d="M21 4a6 6 0 0 1-8 8L6 20a2 2 0 0 1-3-3l8-7a6 6 0 0 1 8-8l-4 4 3 2Z"/>',
  globe: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
  compass: '<path d="m15 8-2 5-5 2 2-5 5-2Z"/><circle cx="12" cy="12" r="9"/>',
  flame: '<path d="M12 2c2 4-2 6 2 9l2-4c7 8 3 15-4 15S2 16 6 10l2 4c3-3 1-7 4-12Z"/>',
  warn: '<path d="m12 3 10 17H2L12 3Zm0 6v5m0 3v.1"/>',
  sliders:
    '<path d="M4 6h6m4 0h6M4 12h10m4 0h2M4 18h2m4 0h10"/><circle cx="12" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="8" cy="18" r="2"/>',
  folder: '<path d="M3 5h6l2 3h10v12H3V5Z"/>',
  target:
    '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 1v3m0 16v3M1 12h3m16 0h3"/>',
  volume: '<path d="M3 10h4l5-5v14l-5-5H3z"/>',
  mountain: '<path d="m2 19 8-13 4 6 2-3 6 10H2ZM8 9l2 3 2-3"/>',
}
export function icon(name: string, size = 15) {
  return (
    '<svg class="icon" aria-hidden="true" width="' +
    size +
    '" height="' +
    size +
    '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">' +
    (paths[name] || paths.box) +
    '</svg>'
  )
}
