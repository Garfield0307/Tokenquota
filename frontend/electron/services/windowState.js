'use strict';

const MAIN_DEFAULT_WIDTH = 1280;
const MAIN_DEFAULT_HEIGHT = 800;
const MAIN_MIN_WIDTH = 1024;
const MAIN_MIN_HEIGHT = 700;
const FLOATING_WIDTH = 96;
const FLOATING_DEFAULT_HEIGHT = 36;
const FLOATING_MARGIN = 24;

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function clamp(value, min, max) {
  if (max < min) {
    return min;
  }
  return Math.min(Math.max(value, min), max);
}

function getWorkAreas(displays) {
  if (!Array.isArray(displays)) {
    return [];
  }
  const areas = [];
  for (const display of displays) {
    if (!display || typeof display !== 'object') {
      continue;
    }
    const area = display.workArea;
    if (
      !area
      || !isFiniteNumber(area.x)
      || !isFiniteNumber(area.y)
      || !isFiniteNumber(area.width)
      || !isFiniteNumber(area.height)
      || area.width <= 0
      || area.height <= 0
    ) {
      continue;
    }
    areas.push({
      x: area.x,
      y: area.y,
      width: area.width,
      height: area.height,
      isPrimary: display.isPrimary === true,
    });
  }
  return areas;
}

function getPrimaryArea(areas) {
  return areas.find((area) => area.isPrimary) || areas[0] || null;
}

function intersectionArea(rect, area) {
  const width = Math.min(rect.x + rect.width, area.x + area.width) - Math.max(rect.x, area.x);
  const height = Math.min(rect.y + rect.height, area.y + area.height) - Math.max(rect.y, area.y);
  if (width <= 0 || height <= 0) {
    return 0;
  }
  return width * height;
}

function fitDimension(value, min, max) {
  const rounded = Math.round(value);
  const lower = Math.max(min, rounded);
  return Math.min(lower, Math.max(max, min));
}

function defaultMainBounds(areas) {
  const area = getPrimaryArea(areas);
  if (!area) {
    return {
      x: 0,
      y: 0,
      width: MAIN_DEFAULT_WIDTH,
      height: MAIN_DEFAULT_HEIGHT,
      maximized: false,
      source: 'default',
    };
  }
  const width = fitDimension(MAIN_DEFAULT_WIDTH, MAIN_MIN_WIDTH, area.width);
  const height = fitDimension(MAIN_DEFAULT_HEIGHT, MAIN_MIN_HEIGHT, area.height);
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    width,
    height,
    maximized: false,
    source: 'default',
  };
}

function validateMainBounds(state, displays) {
  const areas = getWorkAreas(displays);
  if (
    !state
    || typeof state !== 'object'
    || !isFiniteNumber(state.x)
    || !isFiniteNumber(state.y)
    || !isFiniteNumber(state.width)
    || !isFiniteNumber(state.height)
  ) {
    return defaultMainBounds(areas);
  }
  const width = Math.max(MAIN_MIN_WIDTH, Math.round(state.width));
  const height = Math.max(MAIN_MIN_HEIGHT, Math.round(state.height));
  const rect = { x: Math.round(state.x), y: Math.round(state.y), width, height };

  let target = null;
  let bestArea = 0;
  for (const area of areas) {
    const overlap = intersectionArea(rect, area);
    if (overlap > bestArea) {
      bestArea = overlap;
      target = area;
    }
  }
  if (!target) {
    return defaultMainBounds(areas);
  }

  const fittedWidth = fitDimension(width, MAIN_MIN_WIDTH, target.width);
  const fittedHeight = fitDimension(height, MAIN_MIN_HEIGHT, target.height);
  const x = clamp(rect.x, target.x, target.x + Math.max(0, target.width - fittedWidth));
  const y = clamp(rect.y, target.y, target.y + Math.max(0, target.height - fittedHeight));
  const adjusted = x !== rect.x || y !== rect.y;
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: fittedWidth,
    height: fittedHeight,
    maximized: state.maximized === true,
    source: adjusted ? 'adjusted' : 'restored',
  };
}

function defaultFloatingBounds(areas, height) {
  const area = getPrimaryArea(areas);
  if (!area) {
    return {
      x: 0,
      y: 0,
      width: FLOATING_WIDTH,
      height,
      source: 'default',
    };
  }
  return {
    x: Math.round(area.x + area.width - FLOATING_WIDTH - FLOATING_MARGIN),
    y: Math.round(area.y + area.height - height - FLOATING_MARGIN),
    width: FLOATING_WIDTH,
    height,
    source: 'default',
  };
}

function validateFloatingPosition(position, displays, height = FLOATING_DEFAULT_HEIGHT) {
  const areas = getWorkAreas(displays);
  const safeHeight = Math.round(height) || FLOATING_DEFAULT_HEIGHT;
  if (
    !position
    || typeof position !== 'object'
    || !isFiniteNumber(position.x)
    || !isFiniteNumber(position.y)
  ) {
    return defaultFloatingBounds(areas, safeHeight);
  }
  const rect = {
    x: Math.round(position.x),
    y: Math.round(position.y),
    width: FLOATING_WIDTH,
    height: safeHeight,
  };

  let target = null;
  let bestArea = 0;
  for (const area of areas) {
    const overlap = intersectionArea(rect, area);
    if (overlap > bestArea) {
      bestArea = overlap;
      target = area;
    }
  }
  if (!target) {
    return defaultFloatingBounds(areas, safeHeight);
  }

  const x = clamp(rect.x, target.x, target.x + Math.max(0, target.width - FLOATING_WIDTH));
  const y = clamp(rect.y, target.y, target.y + Math.max(0, target.height - safeHeight));
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: FLOATING_WIDTH,
    height: safeHeight,
    source: x !== rect.x || y !== rect.y ? 'adjusted' : 'restored',
  };
}

module.exports = {
  MAIN_DEFAULT_WIDTH,
  MAIN_DEFAULT_HEIGHT,
  MAIN_MIN_WIDTH,
  MAIN_MIN_HEIGHT,
  FLOATING_WIDTH,
  FLOATING_DEFAULT_HEIGHT,
  validateMainBounds,
  validateFloatingPosition,
  defaultFloatingBounds,
};
