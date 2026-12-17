import { clear, el } from '../utils/dom.js';
import { createButton } from './button.js';
import {
  currencySymbol,
  formatAxisAmount,
  formatCurrencyAmount,
  formatMoney,
} from '../utils/money.js';
import {
  buildTrendSegments,
  findNearestIndex,
  scaleDecimalPoints,
  scaledToDecimalString,
} from '../utils/trend.js';
import { formatLocalDateTime, formatShortDateTime } from '../utils/time.js';
import { formatPercent, quotaStatusLabel } from '../utils/quota.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const CHART_HEIGHT = 280;
const PADDING = { top: 20, right: 20, bottom: 36, left: 72 };
let gradientSeq = 0;

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value !== undefined && value !== null) {
      node.setAttribute(key, String(value));
    }
  }
  return node;
}

function parseTime(value) {
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? null : time;
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

export function createTrendChart(container) {
  const root = el('div', { className: 'trend-chart' });
  const stateLayer = el('div', { className: 'trend-chart__state', hidden: true });
  const canvas = el('div', { className: 'trend-chart__canvas' });
  const tooltip = el('div', { className: 'chart-tooltip', role: 'status', hidden: true });
  root.append(stateLayer, canvas, tooltip);
  container.appendChild(root);

  const gradientId = `trend-fill-${++gradientSeq}`;
  let svg = null;
  let hoverLine = null;
  let hoverDot = null;
  let renderedPoints = [];
  let currentData = null;
  let phase = 'empty';
  let errorMessage = '';
  let retryHandler = null;
  let width = 0;

  function hideTooltip() {
    tooltip.hidden = true;
    if (hoverLine) {
      hoverLine.setAttribute('visibility', 'hidden');
    }
    if (hoverDot) {
      hoverDot.setAttribute('visibility', 'hidden');
    }
  }

  function renderState() {
    clear(stateLayer);
    if (phase === 'loading') {
      stateLayer.hidden = false;
      stateLayer.appendChild(el('div', { className: 'trend-chart__loading' }, [
        el('span', { className: 'spinner', 'aria-hidden': 'true' }),
        el('span', { text: '正在加载趋势数据...' }),
      ]));
      return;
    }
    if (phase === 'error') {
      stateLayer.hidden = false;
      const children = [
        el('p', { className: 'trend-chart__message', text: errorMessage || '趋势数据加载失败' }),
      ];
      if (typeof retryHandler === 'function') {
        children.push(createButton({
          label: '重试',
          variant: 'secondary',
          size: 'sm',
          icon: 'refresh',
          onClick: () => retryHandler(),
        }));
      }
      stateLayer.appendChild(el('div', { className: 'trend-chart__state-inner' }, children));
      return;
    }
    if (phase === 'empty') {
      stateLayer.hidden = false;
      stateLayer.appendChild(el('p', {
        className: 'trend-chart__message',
        text: '所选时间范围内暂无历史数据',
      }));
      return;
    }
    stateLayer.hidden = true;
  }

  function renderSvg() {
    clear(canvas);
    svg = null;
    hoverLine = null;
    hoverDot = null;
    renderedPoints = [];
    hideTooltip();
    if (phase !== 'ready' || !currentData) {
      renderState();
      return;
    }
    const points = Array.isArray(currentData.points) ? currentData.points : [];
    if (points.length === 0) {
      phase = 'empty';
      renderState();
      return;
    }
    renderState();
    const measured = Math.max(320, Math.floor(canvas.clientWidth || container.clientWidth || 640));
    width = measured;
    const height = CHART_HEIGHT;
    const plotWidth = Math.max(40, width - PADDING.left - PADDING.right);
    const plotHeight = Math.max(40, height - PADDING.top - PADDING.bottom);
    const scale = scaleDecimalPoints(points);
    let domainMin = scale.min;
    let domainMax = scale.max;
    if (domainMin === domainMax) {
      if (domainMin > 0n) {
        domainMin = 0n;
      } else {
        domainMin -= 1n;
        domainMax += 1n;
      }
    }
    const domainRange = domainMax - domainMin;

    const times = points.map((point) => parseTime(point.fetchedAt)).filter((time) => time !== null);
    const minTime = times.length > 0 ? Math.min(...times) : 0;
    const maxTime = times.length > 0 ? Math.max(...times) : 1;
    const timeRange = Math.max(1, maxTime - minTime);

    const xOf = (time) => PADDING.left + ((time - minTime) / timeRange) * plotWidth;
    const yOf = (value) => {
      const ratio = domainRange === 0n
        ? 0.5
        : Number(value - domainMin) / Number(domainRange);
      return PADDING.top + plotHeight - ratio * plotHeight;
    };

    svg = svgEl('svg', {
      class: 'trend-chart__svg',
      width: '100%',
      height: String(height),
      viewBox: `0 0 ${width} ${height}`,
      role: 'img',
      'aria-label': currentData.mode === 'quota' ? '套餐剩余比例趋势图' : '余额趋势图',
    });
    const defs = svgEl('defs');
    const gradient = svgEl('linearGradient', {
      id: gradientId,
      x1: '0',
      y1: '0',
      x2: '0',
      y2: '1',
    });
    gradient.appendChild(svgEl('stop', { offset: '0%', 'stop-color': 'var(--primary)', 'stop-opacity': '0.28' }));
    gradient.appendChild(svgEl('stop', { offset: '100%', 'stop-color': 'var(--primary)', 'stop-opacity': '0' }));
    defs.appendChild(gradient);
    svg.appendChild(defs);

    const tickCount = 4;
    for (let tickIndex = 0; tickIndex <= tickCount; tickIndex += 1) {
      const value = domainMin + (domainRange * BigInt(tickIndex)) / BigInt(tickCount);
      const y = yOf(value);
      svg.appendChild(svgEl('line', {
        class: 'trend-chart__grid',
        x1: String(PADDING.left),
        y1: String(y),
        x2: String(width - PADDING.right),
        y2: String(y),
      }));
      const symbol = currencySymbol(currentData.currency);
      const axisValue = formatAxisAmount(scaledToDecimalString(value, scale.maxFraction));
      const labelText = currentData.mode === 'quota' ? `${axisValue}%` : `${symbol}${axisValue}`;
      const label = svgEl('text', {
        class: 'trend-chart__axis-label',
        x: String(PADDING.left - 10),
        y: String(y + 4),
        'text-anchor': 'end',
      });
      label.textContent = labelText;
      svg.appendChild(label);
    }

    const xTickCount = 4;
    const dateOnly = currentData.range === '90d';
    for (let tickIndex = 0; tickIndex <= xTickCount; tickIndex += 1) {
      const time = minTime + Math.round(((maxTime - minTime) * tickIndex) / xTickCount);
      const x = xOf(time);
      const anchor = tickIndex === 0 ? 'start' : tickIndex === xTickCount ? 'end' : 'middle';
      const label = svgEl('text', {
        class: 'trend-chart__axis-label',
        x: String(x),
        y: String(height - 10),
        'text-anchor': anchor,
      });
      label.textContent = formatShortDateTime(new Date(time).toISOString(), { dateOnly });
      svg.appendChild(label);
    }

    const pointModels = points.map((point, index) => {
      const time = parseTime(point.fetchedAt);
      const scaled = scale.scaled[index];
      return {
        point,
        time: time === null ? minTime : time,
        x: xOf(time === null ? minTime : time),
        y: yOf(scaled),
      };
    });
    renderedPoints = pointModels;

    const segments = buildTrendSegments(points, currentData.gapSeconds);
    let cursor = 0;
    for (const segment of segments) {
      const segmentModels = pointModels.slice(cursor, cursor + segment.length);
      cursor += segment.length;
      if (segmentModels.length === 0) {
        continue;
      }
      if (segmentModels.length === 1) {
        svg.appendChild(svgEl('circle', {
          class: 'trend-chart__point',
          cx: String(segmentModels[0].x),
          cy: String(segmentModels[0].y),
          r: '3.5',
        }));
        continue;
      }
      const linePath = segmentModels
        .map((model, index) => `${index === 0 ? 'M' : 'L'}${model.x.toFixed(2)} ${model.y.toFixed(2)}`)
        .join(' ');
      const areaPath = `${linePath} L${segmentModels[segmentModels.length - 1].x.toFixed(2)} ${PADDING.top + plotHeight} L${segmentModels[0].x.toFixed(2)} ${PADDING.top + plotHeight} Z`;
      svg.appendChild(svgEl('path', {
        class: 'trend-chart__area',
        d: areaPath,
        fill: `url(#${gradientId})`,
      }));
      svg.appendChild(svgEl('path', {
        class: 'trend-chart__line',
        d: linePath,
      }));
    }

    hoverLine = svgEl('line', {
      class: 'trend-chart__hover-line',
      x1: '0',
      y1: String(PADDING.top),
      x2: '0',
      y2: String(PADDING.top + plotHeight),
      visibility: 'hidden',
    });
    hoverDot = svgEl('circle', {
      class: 'trend-chart__hover-dot',
      cx: '0',
      cy: '0',
      r: '4.5',
      visibility: 'hidden',
    });
    svg.appendChild(hoverLine);
    svg.appendChild(hoverDot);

    const overlay = svgEl('rect', {
      class: 'trend-chart__overlay',
      x: String(PADDING.left),
      y: String(PADDING.top),
      width: String(plotWidth),
      height: String(plotHeight),
      fill: 'transparent',
    });
    overlay.addEventListener('pointermove', (event) => {
      if (renderedPoints.length === 0) {
        return;
      }
      const rect = svg.getBoundingClientRect();
      if (rect.width === 0) {
        return;
      }
      const pointerX = ((event.clientX - rect.left) / rect.width) * width;
      const nearestIndex = findNearestIndex(renderedPoints.map((model) => model.x), pointerX);
      if (nearestIndex < 0) {
        return;
      }
      const model = renderedPoints[nearestIndex];
      hoverLine.setAttribute('x1', String(model.x));
      hoverLine.setAttribute('x2', String(model.x));
      hoverLine.setAttribute('visibility', 'visible');
      hoverDot.setAttribute('cx', String(model.x));
      hoverDot.setAttribute('cy', String(model.y));
      hoverDot.setAttribute('visibility', 'visible');
      renderTooltip(model, width, height);
    });
    overlay.addEventListener('pointerleave', hideTooltip);
    svg.appendChild(overlay);
    canvas.appendChild(svg);
  }

  function renderTooltip(model, chartWidth, chartHeight) {
    const point = model.point;
    clear(tooltip);
    tooltip.appendChild(el('p', {
      className: 'chart-tooltip__time',
      text: formatLocalDateTime(point.fetchedAt, { seconds: true }),
    }));
    if (currentData.mode === 'quota') {
      tooltip.appendChild(el('dl', { className: 'chart-tooltip__rows' }, [
        el('dt', { text: '剩余比例' }),
        el('dd', { text: formatPercent(point.remainingPercent) }),
        el('dt', { text: '已用比例' }),
        el('dd', { text: formatPercent(point.usedPercent) }),
        el('dt', { text: '重置时间' }),
        el('dd', { text: point.resetAt ? formatLocalDateTime(point.resetAt, { seconds: true }) : '--' }),
        el('dt', { text: '状态' }),
        el('dd', { text: quotaStatusLabel(point.status) }),
      ]));
    } else {
      tooltip.appendChild(el('dl', { className: 'chart-tooltip__rows' }, [
        el('dt', { text: '总余额' }),
        el('dd', { text: formatCurrencyAmount(currentData.currency, point.totalBalance) }),
        el('dt', { text: '充值余额' }),
        el('dd', { text: formatMoney(point.toppedUpBalance) }),
        el('dt', { text: '赠送余额' }),
        el('dd', { text: formatMoney(point.grantedBalance) }),
        el('dt', { text: '状态' }),
        el('dd', { text: point.isAvailable ? '可用' : '余额不足' }),
      ]));
    }
    tooltip.hidden = false;
    const tipWidth = tooltip.offsetWidth || 190;
    const tipHeight = tooltip.offsetHeight || 120;
    let left = model.x + 14;
    if (left + tipWidth > chartWidth - 8) {
      left = model.x - tipWidth - 14;
    }
    left = clamp(left, 8, Math.max(8, chartWidth - tipWidth - 8));
    const top = clamp(model.y - tipHeight - 12, 8, Math.max(8, chartHeight - tipHeight - 8));
    tooltip.style.left = `${Math.round(left)}px`;
    tooltip.style.top = `${Math.round(top)}px`;
  }

  function render() {
    if (!currentData && phase === 'ready') {
      phase = 'empty';
    }
    renderSvg();
  }

  const resizeObserver = typeof ResizeObserver === 'function'
    ? new ResizeObserver(() => {
      const nextWidth = Math.floor(canvas.clientWidth || 0);
      if (phase === 'ready' && nextWidth > 0 && nextWidth !== width) {
        renderSvg();
      }
    })
    : null;
  if (resizeObserver) {
    resizeObserver.observe(canvas);
  }

  renderState();

  return {
    setLoading() {
      phase = 'loading';
      errorMessage = '';
      retryHandler = null;
      hideTooltip();
      render();
    },
    setData(data) {
      currentData = data;
      errorMessage = '';
      retryHandler = null;
      phase = data && Array.isArray(data.points) && data.points.length > 0 ? 'ready' : 'empty';
      render();
    },
    setError(message, onRetry) {
      phase = 'error';
      errorMessage = message || '趋势数据加载失败';
      retryHandler = typeof onRetry === 'function' ? onRetry : null;
      hideTooltip();
      render();
    },
    destroy() {
      if (resizeObserver) {
        resizeObserver.disconnect();
      }
      root.remove();
    },
  };
}
