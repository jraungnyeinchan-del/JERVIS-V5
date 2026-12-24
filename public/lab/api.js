/** The signed-in session and the lab's API, shared by the lab and the companion. */

// Kept for this tab only, so closing it locks the lab again.
export const session = {
  get token() {
    return sessionStorage.getItem("lab") || "";
  },
  keep(token) {
    if (token) sessionStorage.setItem("lab", token);
    else sessionStorage.removeItem("lab");
  },
};

export async function labApi(path, { method = "POST", body = {} } = {}) {
  let res;
  let data;
  try {
    res = await fetch(`/api/lab${path}`, {
      method,
      headers: { "content-type": "application/json", ...(session.token && { "x-lab-session": session.token }) },
      ...(method !== "GET" && { body: JSON.stringify(body) }),
    });
    data = await res.json();
  } catch {
    throw Object.assign(new Error("offline"), { code: "offline" });
  }
  if (res.ok && data.ok !== false) return data; // slow work answers 200 first and says how it went inside
  if (data.code === "signed_out") session.keep("");
  throw Object.assign(new Error(data.error), { code: data.code, details: data.details });
}

/** Two tabs must not repair the same skill twice. False when another one already is. */
export const oneAtATime = (work) =>
  navigator.locks
    ? navigator.locks.request("lab-repair", { ifAvailable: true }, async (lock) => (lock ? (await work(), true) : false))
    : work().then(() => true);
