/**
 * Copies the ONNX runtime out of node_modules so the page can load it from this
 * origin. Run by wrangler before every dev/deploy (see "build" in wrangler.jsonc).
 */
import { cp, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const from = new URL("../node_modules/onnxruntime-web/dist/", import.meta.url);
const to = new URL("../public/companion/ort/", import.meta.url);
const files = ["ort.wasm.min.mjs", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"];

try {
  await mkdir(to, { recursive: true });
  for (const file of files) await cp(fileURLToPath(new URL(file, from)), fileURLToPath(new URL(file, to)));
  console.log("[vendor-speech] speech runtime copied");
} catch (error) {
  // The rest of JERVIS does not need this, so a missing package must not block a
  // deploy. The companion page then says the voice is unavailable, and still works.
  console.warn(`[vendor-speech] WARNING: on-device Burmese voice will be missing: ${error.message}`);
}
