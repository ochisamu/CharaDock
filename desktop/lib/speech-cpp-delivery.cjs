// SPDX-License-Identifier: Apache-2.0
const fs = require("node:fs");

// Use v5's local delivery controls as well as the utterance-wide style caption.
// Limit scoped acting to the opening phrase so long replies can settle naturally.
const delivery = {
  happy:     { cue: "cheerful, animated", scope: "fast" },
  surprised: { cue: "startled, incredulous", event: "quick gasp", scope: "emphasis" },
  soft:      { cue: "gentle, breathy", scope: "soft", tempo: 0.88 },
  sad:       { cue: "soft, breathy, reassuring", scope: "soft", tempo: 0.88 },
  angry:     { cue: "stern, measured", scope: "forceful" },
  thinking:  { cue: "hesitant, thoughtful", scope: "slow" },
};

function nativeSpeechChunk(text, settings, referencePath, caption, speed, meanFlow = false) {
  const design = !meanFlow && settings.irodoriMode === "design";
  if (!design && (!referencePath || !fs.existsSync(referencePath))) {
    throw new Error("Irodori v5 Small の参照音声を選択してください。");
  }
  const strength = settings.irodoriEmotionStrength || "natural";
  const acting = caption.dynamic && settings.irodoriAutoEmotion !== false && strength !== "subtle"
    ? delivery[caption.emotion] : null;
  let input = text;
  const options = design ? { voice_caption: settings.irodoriCaption } : {};
  let deliverySpeed = speed;
  if (acting) {
    const span = acting.scope === "soft" ? /^[^。！？!?\n]{1,100}(?=[。！？!?\n]|$)/u : /^[^、。！？!?\n]{1,48}(?=[、。！？!?\n]|$)/u;
    const opening = text.match(span)?.[0];
    const scoped = opening ? `<${acting.scope}>${opening}</${acting.scope}>${text.slice(opening.length)}` : text;
    if (acting.tempo && Number.isFinite(speed)) {
      const factor = strength === "expressive" ? acting.tempo : (1 + acting.tempo) / 2;
      deliverySpeed = Math.max(0.25, speed * factor);
    }
    const event = acting.event && strength === "expressive" ? `[${acting.event}]` : "";
    const tagged = `${event}[${acting.cue}]${scoped}`;
    if (tagged.length <= 4096) input = tagged;
    if (!meanFlow) {
      options.cfg_scale_tag = strength === "expressive" ? 8 : 7;
      options.cfg_scale_instructions = strength === "expressive" ? 7 : 6;
      if (!design) options.cfg_scale_speaker = 4;
    }
  }
  return {
    text, synthesisText: input, speed: deliverySpeed,
    instructions: design ? caption.instruction || undefined : caption.caption,
    v5Options: meanFlow ? undefined : options,
  };
}

module.exports = { nativeSpeechChunk };
