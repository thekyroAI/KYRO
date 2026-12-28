// `pnpm dev`: development on this machine. It is outside src, so the build does not have it. Never put it behind a proxy.
import { serve } from "./src/serve.js";

await serve("development");
