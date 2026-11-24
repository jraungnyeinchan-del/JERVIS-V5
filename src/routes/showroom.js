import { htmlShowroom } from "../ui/showroom.js";
import { htmlEmbed } from "../ui/embed.js";

/**
 * Two display surfaces beyond the main page:
 *
 *   GET /showroom  the Brain Showroom — read-only inventory of what JERVIS
 *                  knows, learned and built. Framed ONLY by nobody
 *                  (frame-ancestors 'none'), same as the chat page.
 *   GET /embed     the embeddable chat — deliberately frameable, so the owner
 *                  can put JERVIS on any other page they control. "နေရာတိုင်း
 *                  chat လို့ ရအောင်" was the request; this is the honest
 *                  mechanism.
 *
 * WHY /embed ALLOWS FRAMING AND / DOES NOT
 * The chat page is a workspace holding the owner's token — framing it would let
 * a hostile page clickjack controls it never showed. The embed page is designed
 * for framing and carries no token of its own: the token arrives in the URL
 * FRAGMENT (#t=...), which browsers never send to any server and which the
 * page moves into localStorage immediately. The owner chooses where to paste
 * that URL; the fragment is readable only by the embed page itself.
 */

const NO_STORE = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

const MAIN_CSP =
  "default-src 'none'; " +
  "style-src 'unsafe-inline'; " +
  "script-src 'unsafe-inline'; " +
  "connect-src 'self'; " +
  "img-src 'self' data:; " +
  "base-uri 'none'; " +
  "form-action 'none'; " +
  "frame-ancestors 'none'";

/**
 * The CSP difference is EXACTLY one directive: frame-ancestors. Everything else
 * on /embed is as strict as the main page, so being frameable does not make it
 * loadable from anywhere else.
 */
const EMBED_CSP = MAIN_CSP.replace("frame-ancestors 'none'", "frame-ancestors *");

export function showroomHandler() {
  return new Response(htmlShowroom(), {
    status: 200,
    headers: {
      ...NO_STORE,
      "content-type": "text/html; charset=utf-8",
      "x-frame-options": "DENY",
      "content-security-policy": MAIN_CSP,
    },
  });
}

export function embedHandler() {
  return new Response(htmlEmbed(), {
    status: 200,
    headers: {
      ...NO_STORE,
      "content-type": "text/html; charset=utf-8",
      // No x-frame-options here on purpose: XFO cannot express "allow all", and
      // a DENY would break the one thing this page exists for.
      "content-security-policy": EMBED_CSP,
    },
  });
}
