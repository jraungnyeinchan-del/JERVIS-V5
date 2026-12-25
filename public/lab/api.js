/** The signed-in session and the lab's API, shared by the lab and the companion. */

// Kept on this device until the owner presses the lock button at the top of
// the lab: unlocking needs the Main password once, staying unlocked needs
// nothing. The server session slides while it is used (src/lab/door.js) and
// the lock button deletes it there as well as here.
const KEY = "lab";
const read = (store) => {
  try {
    return globalThis[store]?.getItem(KEY) || "";
  } catch {
    return "";
  }
};
const write = (store, value) => {
  try {
    if (value) globalThis[store]?.setItem(KEY, value);
    else globalThis[store]?.removeItem(KEY);
  } catch { /* private mode or no storage: the session just does not stick */ }
};

export const session = {
  get token() {
    return read("sessionStorage") || read("localStorage");
  },
  keep(token) {
    write("sessionStorage", token);
    write("localStorage", token);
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
