// What a script that loads lib/server or lib/fortnox needs before anything else: .env, and `server-only` out of the
// way. Import it first. Also the command line flags those scripts read.
import Module from "node:module";
import { loadEnvFile } from "./load-env";

loadEnvFile();

// lib/server and lib/fortnox import `server-only`, which Next provides and a tsx script does not have. It is a guard
// with nothing in it, so here it is nothing.
const load = (Module as unknown as { _load: (req: string, ...rest: unknown[]) => unknown })._load;
(Module as unknown as { _load: typeof load })._load = (req, ...rest) =>
  req === "server-only" ? {} : load(req, ...rest);

export function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
export const flag = (name: string) => process.argv.includes(`--${name}`);
