// The learning both readers' models share (scripts/invoice-train.ts, receipt-train.ts): for one field, over many
// documents, choose among a document's candidates and "not printed", and learn to choose the right one. A softmax
// over the choices, with a little weight decay, by Adam over the whole set at once (a few hundred documents, quick).

/** One document's choice for a field: each candidate's features, which are right (none right: "not printed"). */
export type Choice = { x: number[][]; right: number[]; printed: boolean };

export function fit(
  choices: readonly Choice[],
  K: number,
  epochs: number,
): { weights: number[]; none: number; loss: number } {
  const w = new Array<number>(K).fill(0);
  let none = 0;
  const m = new Array<number>(K + 1).fill(0);
  const v = new Array<number>(K + 1).fill(0);
  const lr = 0.05;
  const decay = 1e-3;
  let loss = 0;
  for (let epoch = 1; epoch <= epochs; epoch++) {
    const g = new Array<number>(K + 1).fill(0);
    loss = 0;
    for (const ch of choices) {
      const z = ch.x.map((x) => x.reduce((s, xi, k) => s + xi * w[k]!, 0));
      const top = Math.max(none, ...z);
      const ez = z.map((zi) => Math.exp(zi - top));
      const en = Math.exp(none - top);
      const sum = en + ez.reduce((a, b) => a + b, 0);
      // The target: the right candidates share it, or none takes it all.
      const target = ch.right.length ? ch.right : null;
      const pRight = target ? target.reduce((s, i) => s + ez[i]!, 0) / sum : en / sum;
      loss -= Math.log(Math.max(pRight, 1e-12));
      // d(-log p_target)/dz_i = p_i - q_i, q the target spread over the right ones.
      ch.x.forEach((x, i) => {
        const p = ez[i]! / sum;
        const q = target?.includes(i) ? ez[i]! / sum / pRight : 0;
        const d = p - q;
        for (let k = 0; k < K; k++) g[k]! += d * x[k]!;
      });
      g[K]! += en / sum - (target ? 0 : 1);
    }
    const n = Math.max(1, choices.length);
    for (let k = 0; k <= K; k++) {
      const param = k < K ? w[k]! : none;
      const grad = g[k]! / n + decay * param;
      m[k] = 0.9 * m[k]! + 0.1 * grad;
      v[k] = 0.999 * v[k]! + 0.001 * grad * grad;
      const step =
        (lr * (m[k]! / (1 - 0.9 ** epoch))) / (Math.sqrt(v[k]! / (1 - 0.999 ** epoch)) + 1e-8);
      if (k < K) w[k] = w[k]! - step;
      else none -= step;
    }
  }
  return {
    weights: w.map((x) => Math.round(x * 1e4) / 1e4),
    none: Math.round(none * 1e4) / 1e4,
    loss: loss / Math.max(1, choices.length),
  };
}
