import { describe, expect, it } from 'vitest';
import { matchFields, FIELD_WEIGHTS, type NamedSearchField } from './session-search';

function fields(parts: Array<[string, string, number]>): NamedSearchField[] {
  return parts.map(([key, text, weight]) => ({ key, text, weight }));
}

describe('matchFields', () => {
  it('matches an empty query against everything with a neutral score', () => {
    const r = matchFields('', fields([['label', 'anything', 1]]));
    expect(r.matched).toBe(true);
    expect(r.score).toBe(0);
  });

  it('treats a whitespace-only query as empty', () => {
    const r = matchFields('   ', fields([['label', 'anything', 1]]));
    expect(r.matched).toBe(true);
    expect(r.score).toBe(0);
  });

  it('matches a contiguous substring', () => {
    const r = matchFields('api', fields([['label', 'api-server', 1]]));
    expect(r.matched).toBe(true);
    expect(r.fields[0].ranges).toEqual([[0, 3]]);
  });

  it('matches a scattered subsequence', () => {
    const r = matchFields('apsv', fields([['label', 'api-server', 1]]));
    expect(r.matched).toBe(true);
  });

  it('does not match when the query is not a subsequence', () => {
    const r = matchFields('xyz', fields([['label', 'api-server', 1]]));
    expect(r.matched).toBe(false);
    expect(r.score).toBe(0);
  });

  it('is case-insensitive', () => {
    const r = matchFields('API', fields([['label', 'api-server', 1]]));
    expect(r.matched).toBe(true);
  });

  it('scores a contiguous match higher than a scattered one', () => {
    const contiguous = matchFields('abc', fields([['label', 'abcxyz', 1]]));
    const scattered = matchFields('abc', fields([['label', 'axbxcx', 1]]));
    expect(contiguous.score).toBeGreaterThan(scattered.score);
  });

  it('scores a start-anchored match higher than a mid-string match', () => {
    const anchored = matchFields('srv', fields([['label', 'srvfoo', 1]]));
    const mid = matchFields('srv', fields([['label', 'foosrv', 1]]));
    expect(anchored.score).toBeGreaterThan(mid.score);
  });

  it('rewards a word-boundary match (after a separator)', () => {
    const boundary = matchFields('s', fields([['label', 'api-server', 1]]));
    const nonBoundary = matchFields('p', fields([['label', 'api-server', 1]]));
    // 's' begins a word (after '-'), 'p' is mid-word in "api".
    expect(boundary.score).toBeGreaterThan(nonBoundary.score);
  });

  it('rewards higher density (filling more of a shorter field)', () => {
    const dense = matchFields('abc', fields([['label', 'abc', 1]]));
    const sparse = matchFields('abc', fields([['label', 'abc-very-long-suffix', 1]]));
    expect(dense.score).toBeGreaterThan(sparse.score);
  });

  it('prefers a label hit over a dir hit at equal text', () => {
    const labelHit = matchFields('foo', fields([
      ['label', 'foo', FIELD_WEIGHTS.label],
      ['dir', 'unrelated', FIELD_WEIGHTS.dir],
    ]));
    const dirHit = matchFields('foo', fields([
      ['label', 'unrelated', FIELD_WEIGHTS.label],
      ['dir', 'foo', FIELD_WEIGHTS.dir],
    ]));
    expect(labelHit.score).toBeGreaterThan(dirHit.score);
  });

  it('reports matched ranges only for fields that matched', () => {
    const r = matchFields('foo', fields([
      ['label', 'foobar', FIELD_WEIGHTS.label],
      ['dir', 'nope', FIELD_WEIGHTS.dir],
    ]));
    expect(r.fields).toHaveLength(1);
    expect(r.fields[0].key).toBe('label');
  });

  it('treats regex metacharacters as literal characters', () => {
    // A query full of regex specials must not throw or be interpreted — it
    // simply fails to be a subsequence of a plain label.
    const r = matchFields('.*+?', fields([['label', 'api-server', 1]]));
    expect(r.matched).toBe(false);
    // And it DOES match when those literals are actually present, in order.
    const r2 = matchFields('a.b', fields([['label', 'a.b.c', 1]]));
    expect(r2.matched).toBe(true);
  });
});
