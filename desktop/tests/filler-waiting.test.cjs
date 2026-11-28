// SPDX-License-Identifier: Apache-2.0
const test = require('node:test'), assert = require('node:assert/strict');
const { PendingFiller, decideFiller, waitingProgressCue } = require('../lib/turn-policy.cjs');
function harness(decide) {
  let now = 0, timer; const spoken = [], attempts = [];
  const pending = new PendingFiller({ decide, emit: text => spoken.push(text), observe: detail => attempts.push(detail),
    now: () => now, setTimer: (callback, delay) => { timer = { callback, at: now + delay }; }, clearTimer: () => { timer = null; } });
  return { pending, spoken, attempts, next: async () => { const current = timer; timer = null; now = current.at; await current.callback(); }, get at() { return timer?.at; } };
}
test('silent decision is reassessed at actual 2/5/9 seconds and emits at most once', async () => {
  const calls = [];
  const h = harness(async state => { calls.push(state); return { text: state.attempt === 3 ? '少し待ってね。' : '' }; });
  for (const at of [2000, 5000, 9000]) { assert.equal(h.at, at); await h.next(); }
  assert.deepEqual(calls.map(v => v.waitingMs), [2000, 5000, 9000]);
  assert.deepEqual(h.spoken, ['少し待ってね。']); assert.equal(h.at, undefined);
});
test('answer/cancellation during a retry prevents any late speech or further decisions', async () => {
  let resolve; const h = harness(state => state.attempt === 1 ? { text: '' } : new Promise(done => { resolve = done; }));
  await h.next(); const running = h.next(); h.pending.stop(); resolve({ text: '遅い結果' }); await running;
  assert.deepEqual(h.spoken, []); assert.equal(h.at, undefined);
});
test('a cue that the active audio route could not accept gets another timed opportunity', async () => {
  let attempts = 0, tick;
  const pending = new PendingFiller({
    decision: { text: '少し待ってね。' },
    decide: async () => ({ text: '少し待ってね。' }),
    emit: () => ++attempts === 2,
    setTimer: callback => { tick = callback; }, clearTimer: () => {},
  });
  await tick();
  assert.equal(pending.closed, false);
  await tick();
  assert.equal(pending.closed, true);
});
test('failed decisions retry within the bounded budget and never force a filler', async () => {
  const h = harness(async () => { throw Error('timeout'); });
  await h.next(); await h.next(); await h.next();
  assert.equal(h.attempts.length, 3); assert.equal(h.at, undefined); assert.deepEqual(h.spoken, []);
});
test('elapsed wait and observed search are passed to the model; recent normalized repeats cannot be selected', async () => {
  let calls = 0;
  const client = { ask: async (state, questions) => {
    calls++;
    assert.equal(state.runtime.waitingSeconds, 5.3);
    assert.equal(state.runtime.previouslySilent, true);
    assert.deepEqual(state.runtime.observedActions, ['web_search_started']);
    assert.equal(questions.requestFiller.criteria.wait_0, '少し時間をちょうだい。');
    assert.equal(Object.values(questions.requestFiller.criteria).includes('少し考えるね！'), false);
    return { needed: { type: 'noul', noul: .8 }, turnFunction: { type: 'choice', choice: 'request', probabilities: { request: .9 } },
      requestFiller: { type: 'choice', choice: 'wait_0', probabilities: { wait_0: .8 } } };
  } };
  const result = await decideFiller(client, '今日の名古屋のニュース', { waitingMs: 5300, attempt: 2, observedActions: ['web_search_started', 'invented'], recentFillers: ['少し考えるね。'], candidates: ['少し考えるね！'], waitingPhrases: ['少し考えるね！', '少し時間をちょうだい。'] });
  assert.equal(result.text, '少し時間をちょうだい。');
  assert.equal((await decideFiller(client, 'ニュース', { candidates: ['少し考えるね！'], recentFillers: [
    '少し考えるね。', 'ちょっと待ってね。', '少しお時間ください。',
  ] })).reason, 'no_fresh_candidates');
  assert.equal(calls, 1);
});

test('long waits get one acknowledgement and at most one later grounded cue', async () => {
  let now = 0;
  let next;
  const spoken = [];
  new PendingFiller({
    retryAtMs: [4000, 8500, 10500], maxEmissions: 2,
    now: () => now, setTimer: (fn, delay) => { next = { fn, delay }; }, clearTimer: () => { next = null; },
    decide: ({ waitingMs }) => waitingMs === 2000 ? { text: 'ちょっと待ってね。' } :
      waitingProgressCue({ waitingMs, activity: 'search-reviewed', lastCue: { waitingMs: 2000 }, language: 'ja' }),
    emit: text => spoken.push(text),
  });
  for (const at of [2000, 4000, 8500]) {
    assert.equal(now + next.delay, at);
    now = at;
    await next.fn();
  }
  assert.deepEqual(spoken, ['ちょっと待ってね。', '調べた内容を整理するね。']);
  assert.equal(next, null);
});

test('waiting without telemetry gets a neutral acknowledgement and no claimed progress', () => {
  const context = { language: 'ja', activity: 'searching', lastCue: { activity: 'searching', waitingMs: 4000 } };
  assert.equal(waitingProgressCue({ waitingMs: 3490, activity: '', lastCue: null }).reason, 'waiting_ack');
  assert.equal(waitingProgressCue({ ...context, waitingMs: 8500 }), null);
  assert.equal(waitingProgressCue({ ...context, waitingMs: 10500 }).reason, 'still_waiting');
  assert.equal(waitingProgressCue({ ...context, lastCue: null, waitingMs: 3900 }).activity, 'searching');
});

test('an explicit silence classification takes precedence over the need score', async () => {
  const client = { ask: async () => ({
    needed: { type: 'noul', noul: .18 },
    turnFunction: { type: 'choice', choice: 'silent', probabilities: { silent: 1 } },
  }) };
  assert.equal((await decideFiller(client, '声は出さずに待ってて')).reason, 'turn_silent');
});

test('a third cue becomes eligible only after a long wait and a different observed stage', () => {
  const context = { language: 'ja', cueCount: 2, lastCue: { activity: 'searching', waitingMs: 9600 } };
  assert.equal(waitingProgressCue({ ...context, waitingMs: 15600, activity: '' }), null);
  assert.equal(waitingProgressCue({ ...context, waitingMs: 15600, activity: 'searching' }), null);
  assert.equal(waitingProgressCue({ ...context, waitingMs: 12500, activity: 'search-reviewed' }), null);
  assert.equal(waitingProgressCue({ ...context, waitingMs: 15600, activity: 'search-reviewed' }).reason, 'observed_progress');
});

test('grounded cues for the same activity avoid recent wording and preserve actual stage', () => {
  const base = { waitingMs: 4000, language: 'ja', lastCue: null };
  const first = waitingProgressCue({ ...base, activity: 'searching' });
  const second = waitingProgressCue({ ...base, activity: 'searching', recentFillers: ['いま情報を調べてるよ！'] });
  const completed = waitingProgressCue({ ...base, activity: 'search-reviewed' });
  assert.equal(first.text, 'いま情報を調べてるよ。');
  assert.equal(second.text, '関係する情報を探してるよ。');
  assert.equal(completed.text, '調べた内容を整理するね。');
  assert.equal(waitingProgressCue({ ...base, activity: '', recentFillers: ['ちょっと待ってね！'] }).text, '少し時間をちょうだい。');
});

test('a different spelling or trailing clause cannot immediately repeat the same hesitation', async () => {
  const client = { ask: async (_state, questions) => {
    assert.ok(!Object.values(questions.filler.criteria).some(text => /うーん|ん〜/u.test(text)));
    assert.deepEqual(Object.values(questions.thinkingSound.criteria).slice(1), ['ええと。']);
    return {
      needed: { type: 'noul', noul: .85 },
      turnFunction: { type: 'choice', choice: 'conversation', probabilities: { conversation: 1 } },
      filler: { type: 'choice', choice: 'phrase_0', probabilities: { phrase_0: 1 } },
    };
  } };
  const result = await decideFiller(client, '急がないから一緒に考えてね。', {
    waitingMs: 3800, audioOnly: true, candidates: ['うーん、そうだね。', 'ん〜。', '一緒に考えよう。'],
    recentFillers: ['う〜ん！'],
  });
  assert.equal(result.text, '一緒に考えよう。');
});
