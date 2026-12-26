// SPDX-License-Identifier: Apache-2.0
const { isSocialConversationTurn, isStandaloneGreeting, normalizedSocialText } = require('./interaction-intent.cjs');
const { fillerCandidates, decideFiller, freshFillerPhrases } = require('./contextual-filler.cjs');

// Context-sensitive confirmations must retain the configured reasoning effort.
function isFastSocialTurn(text, { previousReply = '', hasAttachments = false, hasTools = false } = {}) {
  const value = normalizedSocialText(text);
  const previousNeedsConfirmation = /[?？]|(?:していい|してよい|してもいい|確認して|確認ください)|\b(?:confirm|approve|shall I|may I)\b/iu.test(previousReply);
  return !hasAttachments && !hasTools && isSocialConversationTurn(value)
    && (isStandaloneGreeting(value) || !previousNeedsConfirmation)
    && !value.split(/[、,。.!！?？\n]+/u).some(clause => /^(?:はい|うん|ううん|いいえ|了解|承知|わかった|分かった|ok|okay|いいね|そうだね|なるほど|たしかに|確かに)/iu.test(clause.trim()));
}

// Only self-contained greetings can be answered by returning the greeting.
// Never turn an acknowledgement, a question or a command into a local reply.
function stackchanGreetingReply(text, { stackchanVoice, capturedSubmitRoute, fastSocialTurn, mode } = {}) {
  if (!stackchanVoice || capturedSubmitRoute !== 'new-turn' || mode !== 'chat' || !fastSocialTurn) return '';
  const greeting = normalizedSocialText(text).replace(/[。.!]+$/u, '').trim();
  if (!isStandaloneGreeting(greeting)) return '';
  if (/^こんにち[はわ]$/u.test(greeting)) return 'こんにちは！';
  if (/^こんばん[はわ]$/u.test(greeting)) return 'こんばんは！';
  if (/^おはよう(?:ございます)?$/u.test(greeting)) return greeting + '！';
  return '';
}

function fastReasoningEffort(model, supported = []) {
  const efforts = supported.map(item => typeof item === 'string' ? item : item.reasoningEffort).filter(Boolean);
  if (efforts.length) return efforts.includes('none') ? 'none' : efforts.includes('low') ? 'low' : undefined;
  if (/^gpt-6-(?:sol|luna)(?:$|-)/i.test(model)) return 'none';
  if (/^gpt-6(?:\.1)?-(?:astra|sol)(?:$|-)/i.test(model)) return 'low';
  return undefined;
}

class PendingFiller {
  constructor({ decision, decide, emit, observe = () => {}, isCurrent = () => true, delayMs = 2000,
    retryAtMs = [5000, 9000], maxEmissions = 1, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
    this.closed = false; this.clearTimer = clearTimer;
    let emitted = 0;
    const started = now();
    const schedule = (index) => {
      const target = index === 0 ? delayMs : retryAtMs[index - 1];
      this.timer = setTimer(async () => {
        if (this.closed || !isCurrent()) return this.stop();
        const waitingMs = Math.max(0, now() - started);
        let result;
        try { result = await (decide ? decide({ waitingMs, attempt: index + 1 }) : decision); }
        catch { result = { text: '', reason: 'decision_failed' }; }
        if (this.closed || !isCurrent()) return this.stop();
        try { observe({ attempt: index + 1, waitingMs, neededScore: result?.neededScore ?? null, reason: result?.reason || 'silent' }); } catch {}
        if (result?.text && emit(result.text, result) !== false && ++emitted >= maxEmissions) return this.stop();
        if (decide && index < retryAtMs.length) schedule(index + 1);
        else this.stop();
      }, index === 0 ? delayMs : Math.max(0, target - (now() - started)));
    };
    schedule(0);
  }
  stop() { this.closed = true; this.clearTimer(this.timer); }
}
const WAITING_CUES = {
  ja: {
    searching: ["いま情報を調べてるよ。", "関係する情報を探してるよ。", "手がかりを探してるところだよ。", "いま調べているところ。"],
    "search-reviewed": ["調べた内容を整理するね。", "検索した内容をまとめるね。", "ここから情報を整理するね。", "調べたことをまとめるね。"],
    reasoning: ["もう少し考えてるよ。", "どう答えるか考えてるよ。", "考えをまとめてるところだよ。", "いま考えているところ。"],
    initial: ["ちょっと待ってね。", "少し時間をちょうだい。", "少しだけ待ってね。", "少々お時間をください。"],
    extra: ["もう少しだけ待ってね。", "もう少し時間をちょうだい。", "少し時間をかけさせてね。", "もう少しお時間をください。"],
  },
  en: {
    searching: ["I'm looking it up.", "I'm looking for relevant information.", "I'm still looking into it.", "I'm looking for a lead."],
    "search-reviewed": ["Let me put together what I found.", "I'll sort through the search results.", "Let me go over what turned up.", "I'll pull the search results together."],
    reasoning: ["I'm still thinking it through.", "I'm thinking about how to answer.", "I'm working through it.", "I'm putting my thoughts together."],
    initial: ["Give me a moment.", "One moment, please.", "Give me a second.", "Just a moment."],
    extra: ["Give me a little more time.", "Can I take a little longer?", "I'd like a little more time.", "A little more time, please."],
  },
};

function waitingProgressCue({ waitingMs, activity, lastCue, language, cueCount = Number(Boolean(lastCue)),
  waitingPhrases = [], recentFillers = [] }) {
  const phrases = WAITING_CUES[language === "en" ? "en" : "ja"];
  const fresh = values => freshFillerPhrases(values, recentFillers)[0];
  const progress = fresh(phrases[activity]);
  const sinceLast = waitingMs - (lastCue?.waitingMs || 0);
  const cue = (text, activity, reason) => ({ text, activity, waitingMs, reason });
  if (!lastCue && waitingMs >= 3450) {
    if (progress) return cue(progress, activity, "observed_progress");
    const text = fresh([...waitingPhrases.filter(phrase => phrase.length <= 34), ...phrases.initial]);
    return text ? cue(text, "", "waiting_ack") : null;
  }
  if (!lastCue || sinceLast < 4200 || waitingMs < 8400) return null;
  if (cueCount === 2) {
    // A third cue is only useful in a much longer turn when real work has
    // moved on since the last cue. It cannot be another generic reminder.
    return waitingMs >= 15_500 && progress && activity !== lastCue.activity
      ? cue(progress, activity, "observed_progress") : null;
  }
  if (progress && activity !== lastCue.activity) return cue(progress, activity, "observed_progress");
  if (waitingMs < 9500 || sinceLast < 5300) return null;
  const text = fresh(phrases.extra);
  return text ? cue(text, activity, "still_waiting") : null;
}

module.exports = { isFastSocialTurn, stackchanGreetingReply, decideFiller, fillerCandidates, fastReasoningEffort, PendingFiller, waitingProgressCue };
