'use strict';

/**
 * Parse one SSE text chunk. Returns text remaining after the last complete
 * event frame so callers can keep it for the next chunk.
 */
function parseSseChunk(pending, chunk) {
  const combined = `${pending || ''}${chunk || ''}`.replace(/\r\n/g, '\n');
  const blocks = combined.split('\n\n');
  const rest = blocks.pop();
  const events = [];

  for (const block of blocks) {
    if (!block) {
      continue;
    }
    let eventName = 'message';
    const dataLines = [];
    for (const line of block.split('\n')) {
      if (!line || line.startsWith(':')) {
        continue;
      }
      const colon = line.indexOf(':');
      const field = colon === -1 ? line : line.slice(0, colon);
      let value = colon === -1 ? '' : line.slice(colon + 1);
      if (value.startsWith(' ')) {
        value = value.slice(1);
      }
      if (field === 'event') {
        eventName = value || 'message';
      } else if (field === 'data') {
        dataLines.push(value);
      }
    }
    if (dataLines.length > 0) {
      events.push({ event: eventName, data: dataLines.join('\n') });
    }
  }

  return { rest, events };
}

function parseSseEvent(parsedEvent) {
  if (!parsedEvent || typeof parsedEvent.data !== 'string') {
    return null;
  }
  let payload;
  try {
    payload = JSON.parse(parsedEvent.data);
  } catch {
    return null;
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return null;
  }
  const event = typeof payload.event === 'string' && payload.event
    ? payload.event
    : parsedEvent.event;
  if (!event) {
    return null;
  }
  return { ...payload, event };
}

module.exports = { parseSseChunk, parseSseEvent };
