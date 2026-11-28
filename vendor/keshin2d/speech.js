// Adapted from Keshin2D lipsync.js (MIT, see LICENSE).
// Analyze the PCM already being played by CharaDock.
(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CharaDockKeshinSpeech = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function() {
function lpc(x, P) {
  const n = x.length, R = new Float64Array(P + 1);
  for (let k = 0; k <= P; k++) { let s = 0; for (let i = k; i < n; i++) s += x[i] * x[i - k]; R[k] = s; }
  if (R[0] < 1e-9) return null;
  R[0] *= 1.0001;                                   // 少しだけ白色雑音を足して安定させる
  const a = new Float64Array(P + 1), t = new Float64Array(P + 1);
  a[0] = 1; let E = R[0];
  for (let i = 1; i <= P; i++) {
    let acc = R[i];
    for (let j = 1; j < i; j++) acc += a[j] * R[i - j];
    const k = -acc / E;
    t.set(a);
    for (let j = 1; j < i; j++) a[j] = t[j] + k * t[i - j];
    a[i] = k; E *= 1 - k * k;
    if (E <= 0) return null;
  }
  return a;
}
// LPC の響きの山（フォルマント）を、低いほうから探す
function formants(a, fs) {
  const P = a.length - 1, pk = [];
  let p2 = 0, p1 = 0;
  for (let f = 150; f <= 3600; f += 20) {
    const w = (2 * Math.PI * f) / fs; let re = 1, im = 0;
    for (let k = 1; k <= P; k++) { re += a[k] * Math.cos(k * w); im -= a[k] * Math.sin(k * w); }
    const p = 1 / (re * re + im * im);
    if (p1 > p2 && p1 >= p && f > 190) pk.push([f - 20, p1]);
    p2 = p1; p1 = p;
  }
  return pk;
}

// F2 は、F1 より上の山のうち、いちばん強いもの（声が高いと、倍音の弱い山が間に出るので、最初の山を取ると外れる）
function pickF2(pk, f1) {
  let best = null;
  for (const q of pk) if (q[0] >= Math.max(f1 + 250, 650) && q[0] <= 3000 && (!best || q[1] > best[1])) best = q;
  return best;
}


const centers = {a:[780,1250],i:[290,2300],u:[330,1350],e:[480,1900],o:[480,850]};
function vowel(samples, rate) {
  if (!samples?.length || !Number.isFinite(rate) || rate < 8000) return '';
  samples = samples.subarray(0, Math.ceil(rate * .045));
  const step = Math.max(1, Math.round(rate / 11025));
  const length = Math.floor(samples.length / step);
  if (length < 96) return '';
  const x = new Float64Array(length);
  let energy = 0, crossings = 0, previous = 0;
  for (let i=0; i<length; i++) {
    let mean = 0;
    for (let j=0; j<step; j++) mean += samples[i*step+j];
    mean /= step;
    energy += mean*mean;
    if ((mean>0)!==(previous>0)) crossings++;
    x[i] = (mean - .96*previous) * (.54 - .46*Math.cos(2*Math.PI*i/(length-1)));
    previous = mean;
  }
  if (energy/length < .000025 || crossings*rate/(2*step*length)>3000) return '';
  const fs = rate/step, a = lpc(x, Math.round(fs/1000)+3);
  if (!a) return '';
  const peaks = formants(a,fs), f1 = peaks.find(p=>p[0]>=220 && p[0]<=1200)?.[0];
  const f2 = f1 && pickF2(peaks,f1)?.[0];
  if (!f2) return '';
  let best = '', distance = .45;
  for (const [v,[first,second]] of Object.entries(centers)) {
    const d = Math.log(f1/(first*1.12))**2 + Math.log(f2/(second*1.12))**2;
    if (d < distance) { distance = d; best = v; }
  }
  return best;
}
return {vowel};
});
