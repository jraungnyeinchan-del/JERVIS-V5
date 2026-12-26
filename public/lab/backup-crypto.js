/**
 * The backup secret key, handled where it is typed — on this device.
 *
 * The owner sets a secret key when taking a backup. The key is stretched
 * with PBKDF2-SHA256 (210k rounds) into an AES-GCM key and used to seal the
 * whole memory bundle. Only the sealed envelope ever leaves the device:
 * the server stores ciphertext it cannot open (src/lab/backup.js), and the
 * same envelope also downloads as a file, useless without the key.
 *
 * Restoring in any browser is the mirror image: type the key, the envelope
 * (from the server or from the file) opens HERE, and only the opened bundle
 * is sent back to be written. A wrong key fails GCM authentication and
 * nothing is sent anywhere. The key itself is never transmitted, stored,
 * or recoverable by JERVIS — lose it and that backup stays sealed forever.
 */

const ITERATIONS = 210_000;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const toB64 = (bytes) => {
  let binary = "";
  const view = new Uint8Array(bytes);
  for (let i = 0; i < view.length; i += 8_192) binary += String.fromCharCode(...view.subarray(i, i + 8_192));
  return btoa(binary);
};
const fromB64 = (text) => {
  const binary = atob(text);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
};

async function deriveKey(secret, salt) {
  const base = await crypto.subtle.importKey("raw", encoder.encode(secret), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: ITERATIONS },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

/** Seal `text` (the bundle as JSON) under the owner's secret key. */
export async function encryptBackup(secret, text) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(secret, salt);
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(text));
  return {
    v: 1,
    app: "jervis-backup",
    kdf: "PBKDF2-SHA256",
    iter: ITERATIONS,
    salt: toB64(salt),
    iv: toB64(iv),
    data: toB64(sealed),
  };
}

/** Open an envelope with the owner's secret key. Throws on a wrong key or
 *  a tampered envelope — GCM says so, and the caller says it to the owner. */
export async function decryptBackup(secret, envelope) {
  if (!envelope || envelope.v !== 1 || envelope.kdf !== "PBKDF2-SHA256") throw new Error("not a JERVIS backup");
  const key = await deriveKey(secret, fromB64(envelope.salt));
  const opened = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(envelope.iv) }, key, fromB64(envelope.data));
  return decoder.decode(opened);
}
