import page from "./page.html";
import style from "./style.css";
import client from "./client.txt";
import favicon from "./favicon.svg";
import {
  PLATFORMS,
  CHASSIS_MATERIALS,
  DRIVETRAINS,
  MOTORS,
  BATTERIES,
  TIRES,
  WHEELS,
  WINGS,
  SPRINGS,
  PAINT_COLORS,
  ANODIZED_COLORS,
  DEFAULT_CONFIG,
  PRESET_BUILDS,
  sanitizeConfig,
} from "./specs.js";

const escape = (value) => String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const safeJson = (value) => JSON.stringify(value).replace(/</g, "\\u003c");

async function listGarage(store) {
  const rows = await store.list("build:");
  return rows.reverse().map(([key, v]) => ({
    id: key,
    name: String(v?.name ?? "Custom 1/10 Build"),
    config: sanitizeConfig(v?.config ?? {}),
  }));
}

export default {
  async fetch(request, { store, user, mine } = {}) {
    const { pathname } = new URL(request.url);

    if (pathname === "/style.css") {
      return new Response(style, { headers: { "content-type": "text/css; charset=utf-8" } });
    }
    if (pathname === "/client.js") {
      return new Response(client, { headers: { "content-type": "text/javascript; charset=utf-8" } });
    }
    if (pathname === "/favicon.svg") {
      return new Response(favicon, { headers: { "content-type": "image/svg+xml; charset=utf-8" } });
    }

    if (pathname === "/api/builds" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const name = String(body.name ?? "").trim().slice(0, 60);
      if (!name) return Response.json({ error: "Build name is required" }, { status: 400 });
      const config = sanitizeConfig(body.config ?? {});
      const all = await store.list("build:");
      if (all.length >= 40) await store.delete(all[0][0]);
      const id = `build:${String(Date.now()).padStart(15, "0")}-${crypto.randomUUID().slice(0, 8)}`;
      await store.put(id, { name, config, ...(user ? { by: user } : {}) });
      if (mine) await mine.put("last-config", config);
      return Response.json({ garage: await listGarage(store) });
    }

    if (pathname === "/" && request.method === "GET") {
      const lastConfig = mine ? await mine.get("last-config") : null;
      const initialConfig = lastConfig ? sanitizeConfig(lastConfig) : DEFAULT_CONFIG;
      const garage = await listGarage(store);

      const bootJson = safeJson({
        initialConfig,
        garage,
        catalog: {
          PLATFORMS,
          CHASSIS_MATERIALS,
          DRIVETRAINS,
          MOTORS,
          BATTERIES,
          TIRES,
          WHEELS,
          WINGS,
          SPRINGS,
          PAINT_COLORS,
          ANODIZED_COLORS,
          PRESET_BUILDS,
        },
      });

      const html = page
        .replace("{{user_name}}", () => (user ? escape(user.name) : "Guest"))
        .replace("{{boot_json}}", () => bootJson);

      return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
    }

    return new Response("Not found", { status: 404 });
  },

  async share({ store }) {
    const garage = await listGarage(store);
    return { builds: garage.map(({ name, config }) => ({ name, config })) };
  },

  async about({ store, user }) {
    if (!user) return { builds: [] };
    const rows = await store.list("build:");
    const builds = rows
      .filter(([, v]) => v?.by?.id === user.id)
      .map(([, v]) => ({ name: v.name, config: sanitizeConfig(v.config) }));
    return { builds };
  },

  async forget({ store, user }) {
    if (!user) return;
    const rows = await store.list("build:");
    for (const [key, value] of rows) {
      if (value?.by?.id === user.id) {
        const { by: _removed, ...anon } = value;
        await store.put(key, anon);
      }
    }
  },

  async seed({ builds = [] } = {}, { store }) {
    const existing = await store.list("build:");
    if (existing.length > 0) return;
    const list = builds.length ? builds : PRESET_BUILDS.slice(0, 3);
    for (const [idx, b] of list.entries()) {
      if (b?.name) {
        await store.put(`build:${String(idx).padStart(6, "0")}`, {
          name: String(b.name).slice(0, 60),
          config: sanitizeConfig(b.config ?? {}),
        });
      }
    }
  },
};
