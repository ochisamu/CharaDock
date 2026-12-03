// SPDX-License-Identifier: Apache-2.0
(() => {
  'use strict';
  const engineURL = new URL('../vendor/keshin2d/player.js', document.currentScript.src).href;
  const assetRoot = new URL('../assets/', document.currentScript.src);
  const emotions = {
    neutral: '通常', happy: '笑顔', joy: '笑顔', proud: 'にこ', soft: '照れ',
    surprised: '驚き', thinking: '思案', worried: '困り', sad: '困り', angry: '怒り', exasperated: '思案',
  };

  function create({onError = console.warn} = {}) {
    let active = null;
    let expressionName = '通常';
    let expires = 0, intensity = 1;

    function dispose() {
      if (active) {
        active.abort.abort();
        active.context?.getExtension('WEBGL_lose_context')?.loseContext();
        active = null;
      }
      expressionName = '通常';
      expires = 0;
    }

    function sync(descriptor, characterId) {
      const model = descriptor?.model;
      const builtIn = descriptor?.characterId === characterId && /^[a-z]+-avatar$/.test(characterId) &&
        typeof model === 'string' && /^[a-z]+(?:-[a-z]+)?$/.test(model) && descriptor.id === 'keshin2d-' + model;
      const imported = characterId && descriptor?.characterId === characterId && descriptor.kind === 'keshin2d' &&
        /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(descriptor.id);
      if (!builtIn && !imported) {
        dispose();
        return;
      }
      const identity = builtIn ? model : descriptor.id;
      const url = builtIn ? new URL(characterId + '/keshin2d/' + model, assetRoot).href : new URL('/api/keshin/'+identity,assetRoot).href;
      if (active?.model === identity && active.characterId === characterId) return active.loading;
      dispose();
      const entry = {model: identity, characterId, abort: new AbortController(), player: null, context: null};
      active = entry;
      entry.loading = (async () => {
        try {
          const engine = await import(engineURL);
          entry.abort.signal.throwIfAborted();
          const canvas = document.createElement('canvas');
          entry.context = canvas.getContext('webgl2', {alpha: true, premultipliedAlpha: true, antialias: true});
          if (!entry.context) throw new Error('Keshin2D requires WebGL2');
          canvas.addEventListener('webglcontextlost', () => {
            if (active === entry) fail(entry, new Error('Keshin2D WebGL context lost'));
          });
          entry.player = await engine.createPlayer(canvas, url, entry.abort.signal);
        } catch (error) { fail(entry, error); }
      })();
      return entry.loading;
    }

    function fail(entry, error) {
      if (active !== entry) return;
      dispose();
      onError(error);
    }

    function draw(input = {}) {
      const entry = active;
      if (!entry?.player) return null;
      try {
        return entry.player.draw(input, performance.now() < expires ? expressionName : '通常', intensity);
      } catch (error) {
        fail(entry, error);
        return null;
      }
    }

    function expression(input) {
      if (!active || (input?.characterId && input.characterId !== active.characterId)) return;
      const emotion = input?.emotion || input?.reaction;
      if (!Object.hasOwn(emotions, emotion)) return;
      expressionName = emotions[emotion];
      intensity = Math.min(1.2, Math.max(0, Number.isFinite(input.intensity) ? input.intensity : 1));
      expires = performance.now() + Math.max(0, Math.min(10000, Number(input?.durationMs) || 1500));
    }

    return {sync, draw, expression, dispose, status: () => ({identity: active?.model || '', ready: Boolean(active?.player)})};
  }
  window.CharaDockKeshinAvatar = {create};
})();
