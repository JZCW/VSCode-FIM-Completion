import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseSseChunk, parseSseEvent, SSE_DONE } from '../sse';

describe('parseSseEvent', () => {
  it('extracts the data payload', () => {
    assert.equal(
      parseSseEvent('data: {"a":1}'),
      '{"a":1}'
    );
  });

  it('joins multi-line data with newline', () => {
    assert.equal(
      parseSseEvent('data: line1\ndata: line2'),
      'line1\nline2'
    );
  });

  it('ignores event:/id:/comment lines and empty events', () => {
    assert.equal(parseSseEvent('event: foo\nid: 3\ndata: x'), 'x');
    assert.equal(parseSseEvent('event: foo'), undefined);
    assert.equal(parseSseEvent(': keep-alive'), undefined);
  });
});

describe('parseSseChunk', () => {
  it('parses complete events separated by blank lines', () => {
    const { events, rest } = parseSseChunk(
      'data: a\n\ndata: b\n\n',
      ''
    );
    assert.deepEqual(events, ['a', 'b']);
    assert.equal(rest, '');
  });

  it('keeps incomplete trailing event in rest', () => {
    const { events, rest } = parseSseChunk('data: a\n\ndata: pa', '');
    assert.deepEqual(events, ['a']);
    assert.equal(rest, 'data: pa');
  });

  it('buffers across chunk boundaries', () => {
    let state = parseSseChunk('data: pa', '');
    assert.equal(state.rest, 'data: pa');
    state = parseSseChunk('rt1\n\n', state.rest);
    assert.deepEqual(state.events, ['part1']);
    assert.equal(state.rest, '');
  });

  it('returns [DONE] as the payload', () => {
    const { events } = parseSseChunk(`data: ${SSE_DONE}\n\n`, '');
    assert.deepEqual(events, [SSE_DONE]);
  });

  it('handles CRLF line endings', () => {
    const { events } = parseSseChunk('data: a\r\n\r\ndata: b\r\n\r\n', '');
    assert.deepEqual(events, ['a', 'b']);
  });
});
