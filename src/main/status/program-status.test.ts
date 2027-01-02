import { describe, expect, it } from 'vitest';
import { ProgramStatusReader } from './program-status';

const ESC = '\x1b';
const ST = `${ESC}\\`;
const BEL = '\x07';
const b64 = (text: string) => Buffer.from(text).toString('base64');
const report = (pairs: string, end = ST) => `${ESC}]7501;${pairs}${end}`;

function read(...chunks: string[]) {
  const reader = new ProgramStatusReader();
  const results = chunks.map(chunk => reader.feed(chunk));
  return { reader, status: reader.summary(), last: results.at(-1)! };
}

describe('ProgramStatusReader', () => {
  it('reads a report with either terminator, among other output', () => {
    expect(read(`${ESC}[2Jhello${report('state=working')}more`).status).toEqual({ state: 'working' });
    expect(read(`${ESC}]0;title${BEL}${report('state=done', BEL)}`).status).toEqual({ state: 'done' });
    expect(read('plain output').status).toBeNull();
  });

  it('reads a report split at every possible point', () => {
    const text = `x${report(`state=blocked:kind=question:msg=${b64('Which one?')}`)}y`;
    for (let cut = 1; cut < text.length; cut++) {
      expect(read(text.slice(0, cut), text.slice(cut)).status).toEqual({ state: 'blocked', kind: 'question', message: 'Which one?' });
    }
    expect(read(...text).status).toMatchObject({ state: 'blocked' });
  });

  it('follows the grammar: spaces, unknown keys, malformed pairs and repeated keys', () => {
    expect(read(report(' state = working : color=red : nonsense : Bad=1 : state=done ')).status).toEqual({ state: 'done' });
    expect(read(report('state=blocked:kind=coffee')).status).toEqual({ state: 'blocked' });
    expect(read(report('state=done:kind=permission')).status).toEqual({ state: 'done' });
  });

  it.each([
    ['no state', 'app=x'],
    ['an unknown state', 'state=paused'],
    ['an empty id', 'state=done:id='],
    ['an invalid id', 'state=done:id=a//b'],
    ['an id that is too deep', 'state=done:id=1/2/3/4/5/6/7/8/9'],
    ['an id segment that is too long', `state=done:id=${'a'.repeat(33)}`],
    ['a key that is too long', `state=done:${'k'.repeat(17)}=1`],
    ['an app name that is too long', `state=done:app=${'a'.repeat(33)}`],
    ['invalid base64', 'state=done:msg=a=b'],
    ['a control character', `state=done:msg=${b64('a\x1b[31mb')}`],
    ['invalid UTF-8', `state=done:msg=${Buffer.from([0xff, 0xfe]).toString('base64')}`],
    ['a message that is too long', `state=done:msg=${b64('x'.repeat(2049))}`],
    ['a title that is too long', `state=done:title=${b64('x'.repeat(193))}`],
    ['a sequence that is too long', `state=done:${'a=b:'.repeat(1100)}`],
  ])('ignores a report with %s and keeps the last one', (_name, pairs) => {
    const { status, last } = read(report('state=working'), report(pairs));
    expect(status).toEqual({ state: 'working' });
    expect(last.changed).toBe(false);
  });

  it('removes invisible and direction-changing characters from text', () => {
    expect(read(report(`state=blocked:msg=${b64('run \u202Eevil\u200B now')}`)).status?.message).toBe('run evil now');
  });

  it('replaces a record instead of merging it', () => {
    expect(read(report(`state=blocked:kind=permission:msg=${b64('old')}`), report('state=blocked')).status).toEqual({ state: 'blocked' });
  });

  it('puts a block first, then work, then the program itself', () => {
    const { reader } = read(report('state=done'), report(`state=working:id=a:title=${b64('Run tests')}`));
    expect(reader.summary()).toEqual({ state: 'working', message: 'Run tests' });
    reader.feed(report('state=blocked:kind=permission:id=a/b'));
    expect(reader.summary()).toEqual({ state: 'blocked', kind: 'permission' });
    reader.feed(report('state=clear:id=a'));
    expect(reader.summary()).toEqual({ state: 'done' });
    reader.feed(report('state=error:id=late'));
    expect(reader.summary()).toEqual({ state: 'done' });
  });

  it('clears one branch, or everything', () => {
    const { reader } = read(report('state=working:id=a'), report('state=working:id=ab'), report('state=working:id=a/x'));
    reader.feed(report('state=clear:id=a'));
    expect(reader.hasStatus).toBe(true);
    reader.feed(report('state=clear:id=ab'));
    expect(reader.hasStatus).toBe(false);
    expect(reader.feed(report('state=clear')).changed).toBe(false);
    reader.feed(report('state=done') + report('state=done:id=a') + report('state=clear'));
    expect(reader.hasStatus).toBe(false);
  });

  it('forgets everything on a terminal reset, and live work on a new shell prompt', () => {
    expect(read(report('state=done'), `${ESC}c`).status).toBeNull();
    expect(read(report('state=working'), `${ESC}]133;A${ST}`).status).toBeNull();
    expect(read(report('state=working'), `${ESC}]13`, `3;A${BEL}`).status).toBeNull();
    expect(read(report('state=done'), `${ESC}]133;A${ST}`).status).toEqual({ state: 'done' });
  });

  it('keeps at most 256 records, dropping the least recently updated', () => {
    const { reader } = read(report('state=blocked:id=first'));
    for (let i = 0; i < 256; i++) reader.feed(report(`state=done:id=n${i}`));
    expect(reader.summary()).toEqual({ state: 'done' });
  });

  it('notices a support query, and never mistakes a report for one', () => {
    expect(read(`${ESC}]7501;?${BEL}`).last).toEqual({ changed: false, queried: true });
    expect(read(report('?:states=idle')).last.queried).toBe(false);
    expect(read(report('state=idle')).last.queried).toBe(false);
  });

  it('gives up on a sequence that never ends, or that another escape cuts off', () => {
    const { reader } = read(`${ESC}]7501;state=done`, 'x'.repeat(5000));
    expect(reader.feed(report('state=working')).changed).toBe(true);
    expect(read(`${ESC}]7501;state=done${ESC}[0m${BEL}`).status).toBeNull();
  });
});
