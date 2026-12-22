/** The storeroom's page. What it does is in store.js. */
import * as store from "./store.js";

const WRONG = {
  not_a_box: "ဒါက JERVIS သေတ္တာဖိုင် မဟုတ်ဘူး။",
  box_damaged: "ဒီသေတ္တာဖိုင် မပြည့်စုံဘူး၊ ဒါမှမဟုတ် ပျက်နေတယ်။ ဖုန်းထဲက ပစ္စည်းတွေကို မဖယ်ပါနဲ့၊ နောက်တစ်ခါ ပြန်ထုပ်ပါ။",
  QuotaExceededError: "ဒီဖုန်းမှာ နေရာ ပြည့်သွားပြီ။ အောက်က “သေတ္တာ” နဲ့ အပြင်ကို ထုတ်ပြီး နေရာလွတ် ယူပါ။",
};
const why = (error) => WRONG[error?.code] || WRONG[error?.name] || "မအောင်မြင်လိုက်ဘူး။ Private window ဆိုရင် ရိုးရိုး window နဲ့ ဖွင့်ကြည့်ပါ။";

export function size(bytes) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (bytes >= 1000 && i < units.length - 1) (bytes /= 1000), (i += 1);
  return `${bytes < 10 && i ? bytes.toFixed(1) : Math.round(bytes)} ${units[i]}`;
}

export function setUpStoreroom({ $, el, deleteButton }) {
  let shelf = "";
  let limit = 30;
  let box = null; // the box open right now, readable without copying it back
  let drawing = 0;
  const own = [];
  const nameOf = (key) => store.SHELVES[key] || key;
  const button = (textContent, onclick, className = "quiet") => el("button", { type: "button", className, textContent, onclick });

  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = el("a", { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 600_000); // a 2 GB save takes its time
  }

  async function show(item, into) {
    const blob = (await store.read(item.id)) || box?.blobs.get(item.hash);
    if (!blob) return into.replaceChildren(el("p", { className: "note", textContent: `ဒါက “${item.box}” ထဲမှာ ရှိတယ်။ အောက်က “သေတ္တာ ဖွင့်မယ်” နဲ့ အဲဒီဖိုင်ကို ရွေးပေးရင် ဒီမှာ ကြည့်လို့ ရမယ်။` }));
    const type = item.mime || "";
    const parts = [];
    const media = /^image\//.test(type) ? "img" : /^video\//.test(type) ? "video" : /^audio\//.test(type) ? "audio" : "";
    if (media) {
      const view = el(media, { src: URL.createObjectURL(blob), ...(media === "img" ? { alt: item.title } : { controls: true }) });
      view.onload = view.onemptied = () => media === "img" && URL.revokeObjectURL(view.src);
      parts.push(view);
    } else if (item.text) {
      const text = await blob.slice(0, 200_000).text();
      parts.push(el(item.shelf === "code" ? "pre" : "p", { className: "report", textContent: text }));
    }
    parts.push(button("ဖိုင်အဖြစ် ထုတ်ယူမယ်", () => download(blob, /\.\w{1,5}$/.test(item.title) ? item.title : `${item.title.replace(/[\\/:*?"<>|]/g, " ")}.txt`)));
    into.replaceChildren(...parts);
  }

  function card(item) {
    const inside = el("div");
    const more = el("details", {}, el("summary", { textContent: "ကြည့်မယ်" }), inside);
    more.ontoggle = () => (more.open ? show(item, inside).catch((e) => (inside.textContent = why(e))) : inside.replaceChildren());
    const place = el("select", {}, ...[...new Set([...Object.keys(store.SHELVES), ...own, item.shelf])].map((k) => el("option", { value: k, textContent: nameOf(k), selected: k === item.shelf })));
    place.setAttribute("aria-label", `${item.title} ကို ထားမယ့် စင်`);
    place.onchange = async () => {
      await store.move(item.id, place.value);
      draw();
    };
    const where = !item.here ? `“${item.box}” ထဲမှာ` : item.box ? "ဖုန်းထဲမှာရော သေတ္တာထဲမှာပါ" : "ဖုန်းထဲမှာ";
    return el("article", { className: "item" },
      el("h3", { textContent: item.title }),
      el("p", { className: "state", textContent: `${new Date(item.at).toLocaleDateString("my-MM", { dateStyle: "medium" })}၊ ${size(item.size)}၊ ${where}` }),
      more,
      el("div", { className: "row place" }, place, deleteButton(async () => {
        await store.remove(item.id);
        draw();
      })));
  }

  async function draw() {
    const mine = ++drawing;
    try {
      const query = $("find").value;
      const [names, sum, page, room] = [await store.shelves(), await store.counts(), await store.list({ shelf, query, limit }), await store.space()];
      if (mine !== drawing) return;
      own.splice(0, own.length, ...names);
      const tab = (key, label, count) => {
        const b = button(`${label} ${count}`, () => ((shelf = key), (limit = 30), draw()), "shelf");
        b.setAttribute("aria-pressed", String(shelf === key));
        return b;
      };
      $("shelves").replaceChildren(
        tab("", "အားလုံး", sum.items),
        ...[...new Set([...Object.keys(store.SHELVES), ...own])].filter((k) => sum.shelves[k] || own.includes(k)).map((k) => tab(k, nameOf(k), sum.shelves[k] || 0))
      );
      $("room").textContent = `ပစ္စည်း ${sum.items} ခု။ ဒီဖုန်းမှာ ${size(sum.bytes)} သုံးထားပြီး ${room.free ? `${size(room.free)} လောက် ထပ်ဆံ့မယ်` : "ကျန်တဲ့နေရာကို browser က မပြောဘူး"}။${sum.boxed ? ` အပြင်သေတ္တာထဲမှာ ${sum.boxed} ခု ရှိတယ်။` : ""}`;
      $("risk").hidden = room.kept || !sum.items;
      $("packGo").disabled = !sum.unboxed;
      $("packNote").textContent = sum.unboxed ? `သေတ္တာ မထုပ်ရသေးတာ ${sum.unboxed} ခု ရှိတယ်။` : sum.items ? "အကုန် သေတ္တာထဲ ရောက်ပြီးသား။" : "";
      $("stored").replaceChildren(
        ...(page.items.length ? page.items.map(card) : [el("p", { className: "note", textContent: query || shelf ? "ဒီမှာ ဘာမှ မတွေ့ဘူး။" : "ဘာမှ မရှိသေးဘူး။ အပေါ်မှာ စာရေးပြီး ဒါမှမဟုတ် ဖိုင်ရွေးပြီး စသိမ်းပါ။" })]),
        ...(page.more ? [button("နောက်ထပ် ပြပါ", () => ((limit += 30), draw()))] : [])
      );
    } catch (error) {
      if (mine === drawing) $("storeNote").textContent = why(error);
    }
  }

  /** Runs one job at a time and always says how it ended. */
  let busy = false;
  async function during(note, message, work) {
    if (busy) return;
    busy = true;
    note.textContent = message;
    try {
      note.textContent = (await work()) || "";
    } catch (error) {
      note.textContent = why(error);
    } finally {
      busy = false;
      draw();
    }
  }

  $("noteForm").onsubmit = (event) => {
    event.preventDefault();
    const text = $("noteText").value.trim();
    if (!text) return $("noteText").focus();
    during($("storeNote"), "သိမ်းနေတယ်", async () => {
      const { isNew } = await store.putNote(text);
      $("noteText").value = "";
      store.askToKeep().then(draw, () => {});
      return isNew ? "“မှတ်စု” စင်ပေါ် တင်ပြီးပြီ။" : "ဒါက သိမ်းပြီးသား ရှိတယ်။";
    });
  };
  $("files").onchange = () => {
    const files = [...$("files").files];
    $("files").value = "";
    if (!files.length) return;
    during($("storeNote"), "သိမ်းနေတယ်", async () => {
      store.askToKeep().then(draw, () => {});
      const placed = {};
      let twice = 0;
      for (const [i, file] of files.entries()) {
        $("storeNote").textContent = `သိမ်းနေတယ် ${i + 1}/${files.length}: ${file.name}`;
        const { isNew } = await store.putFile(file);
        if (isNew) placed[store.shelfFor(file)] = (placed[store.shelfFor(file)] || 0) + 1;
        else twice += 1;
      }
      const where = Object.entries(placed).map(([k, n]) => `${nameOf(k)} ${n} ခု`).join("၊ ");
      return [where && `တင်ပြီးပြီ: ${where}။`, twice && `${twice} ခုက သိမ်းပြီးသား။`].filter(Boolean).join(" ");
    });
  };
  let typing;
  $("find").oninput = () => {
    clearTimeout(typing);
    typing = setTimeout(() => ((limit = 30), draw()), 250);
  };
  $("shelfForm").onsubmit = async (event) => {
    event.preventDefault();
    const name = $("shelfName").value.replace(/\s+/g, " ").trim();
    if (!name) return $("shelfName").focus();
    if (!Object.values(store.SHELVES).includes(name)) await store.addShelf(name).catch(() => {});
    $("shelfName").value = "";
    draw();
  };

  $("packGo").onclick = () =>
    during($("boxNote"), "ထုပ်နေတယ်", async () => {
      const packed = await store.pack();
      if (!packed) return "ထုပ်စရာ မရှိဘူး။";
      download(packed.file, packed.name);
      return `ပစ္စည်း ${packed.count} ခုကို “${packed.name}” ထဲ ထည့်ပြီး Downloads ထဲ ချပေးလိုက်ပြီ။ SD card ဒါမှမဟုတ် ကွန်ပျူတာထဲ ရွှေ့ပြီးရင် “သေတ္တာ ဖွင့်မယ်” နဲ့ ပြန်ရွေးပါ။ မှန်မမှန် စစ်ပေးမယ်။${packed.left ? ` ကျန်သေးတဲ့ ${packed.left} ခုကို ဒါကို စစ်ပြီးမှ ထပ်ထုပ်ပါ။` : ""}`;
    });

  function boxActions() {
    const actions = [];
    if (box?.here.length) {
      const free = deleteButton(async () => {
        await store.letGo(box.here);
        $("boxNote").textContent = `${box.here.length} ခုကို ဖုန်းထဲက ဖယ်ပြီးပြီ။ “${box.name}” ကို မဖျက်မိပါစေနဲ့၊ အဲဒါက တစ်ခုတည်းသော မိတ္တူ ဖြစ်သွားပြီ။`;
        box.here = [];
        boxActions();
        draw();
      }, `${box.here.length} ခုကို ဖုန်းထဲက ဖယ်ပြီး နေရာလွတ်ယူမယ်`);
      actions.push(free);
    }
    if (box?.away.length) {
      actions.push(button(`${box.away.length} ခုကို ဖုန်းထဲ ပြန်ထည့်မယ်`, () =>
        during($("boxNote"), "ပြန်ထည့်နေတယ်", async () => {
          await store.takeBack(box);
          const count = box.away.length;
          box.away = [];
          boxActions();
          return `${count} ခု ပြန်ရောက်ပြီ။`;
        })));
    }
    $("boxActions").replaceChildren(...actions);
  }
  $("boxFile").onchange = () => {
    const [file] = $("boxFile").files;
    $("boxFile").value = "";
    if (!file) return;
    during($("boxNote"), "စစ်နေတယ်", async () => {
      box = null;
      boxActions();
      box = await store.inspect(file, (n, all) => ($("boxNote").textContent = `စစ်နေတယ် ${n}/${all}`));
      boxActions();
      return `“${box.name}” မှန်တယ်။ ပစ္စည်း ${box.blobs.size} ခု အပြည့်အစုံ ပါတယ်။ ဒီစာမျက်နှာ ဖွင့်ထားသရွေ့ အဲဒါတွေကို တိုက်ရိုက် ကြည့်လို့ ရတယ်။`;
    });
  };

  return {
    draw,
    /** JERVIS's finished work, put on its own shelves without being asked. */
    async keepWork(works) {
      await store.bringIn(works).catch(() => {});
      draw();
    },
  };
}
