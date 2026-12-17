const SVG_NS = 'http://www.w3.org/2000/svg';

const ICONS = {
  plus: ['M8 3v10', 'M3 8h10'],
  refresh: ['M13 8a5 5 0 1 1-1.6-3.7', 'M13 3v3h-3'],
  back: ['M10 3L5 8l5 5'],
  folder: ['M2.5 4.5h4l1.3 1.5h5.7v6.5h-11z'],
  external: ['M9 3h4v4', 'M13 3L7 9', 'M11 9v3.5H3.5V5H7'],
  close: ['M4 4l8 8', 'M12 4l-8 8'],
  trash: ['M3 5h10', 'M6 5V3.5h4V5', 'M4.5 5l.6 8h5.8l.6-8'],
  edit: ['M3 13l.7-3 7.5-7.5 2.3 2.3L6 12.3z'],
  key: ['M9.5 4.5a3 3 0 1 1-2.2 5l-4.3 4.3v2.2h2.2l4.3-4.3a3 3 0 0 0 0-7.2z', 'M10 6.5h.01'],
  eye: ['M1.8 8s2.3-4 6.2-4 6.2 4 6.2 4-2.3 4-6.2 4-6.2-4-6.2-4z', 'M8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4z'],
  eyeOff: ['M2 2l12 12', 'M6.2 4.4A6.7 6.7 0 0 1 8 4c3.9 0 6.2 4 6.2 4a10.4 10.4 0 0 1-1.7 2.1', 'M9.8 11.6A6.3 6.3 0 0 1 8 12c-3.9 0-6.2-4-6.2-4a10.6 10.6 0 0 1 2-2.4', 'M6.7 6.7a2 2 0 0 0 2.6 2.6'],
  alert: ['M8 2.5l5.8 10.5H2.2z', 'M8 6.5v3.2', 'M8 11.5h.01'],
  info: ['M8 14a6 6 0 1 0 0-12 6 6 0 0 0 0 12z', 'M8 7.5v3.5', 'M8 5h.01'],
  check: ['M3 8.5l3 3 7-7'],
  shield: ['M8 2l5 2v4c0 3-2.2 5-5 6-2.8-1-5-3-5-6V4z', 'M5.8 8l1.6 1.6 2.8-2.8'],
  chevronDown: ['M4 6l4 4 4-4'],
  copy: ['M5.5 5.5h7v7h-7z', 'M3.5 10.5v-7h7'],
};

export function createIcon(name, { size = 16, className = '' } = {}) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.5');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  if (className) {
    svg.setAttribute('class', className);
  }
  const paths = ICONS[name] || ICONS.info;
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
  }
  return svg;
}
