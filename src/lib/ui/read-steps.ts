"use client";

// An answer streamed as lines of JSON (lib/receipt-read-steps.ts): each step told to `onStep` as it comes, then the
// result. Throws when the answer fails or ends without one.
import type { ReadStep } from "@/lib/receipt-read-steps";

export async function readSteps<T>(res: Response, onStep: (step: ReadStep) => void): Promise<T> {
  if (!res.ok || !res.body) throw new Error(String(res.status));
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffered = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buffered += value;
    let nl: number;
    while ((nl = buffered.indexOf("\n")) >= 0) {
      const line = buffered.slice(0, nl).trim();
      buffered = buffered.slice(nl + 1);
      if (!line) continue;
      const msg = JSON.parse(line) as { result?: T; error?: string } | ReadStep;
      if ("result" in msg) return msg.result as T;
      if ("error" in msg) throw new Error(msg.error);
      if ("step" in msg) onStep(msg);
    }
    if (done) throw new Error("ended");
  }
}
