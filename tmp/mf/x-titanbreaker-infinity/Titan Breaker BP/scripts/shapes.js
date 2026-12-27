// TITAN BREAKER ∞ - geometría de los modos de minado

// Bloques libres de alto en cada escalón de los modos de escalera
const ALTO_ESCALERA = 4;

export const MODES = [
  { id: "area", name: "Área 3x3", short: "Un plano de 3x3 frente a ti", icon: "textures/items/iron_pickaxe" },
  { id: "cubo", name: "Cubo 3x3x3", short: "Un cubo completo alrededor", icon: "textures/items/diamond_pickaxe" },
  { id: "tunel", name: "Túnel", short: "Una línea recta hacia adentro", icon: "textures/items/stone_pickaxe" },
  { id: "tunel3", name: "Túnel ancho", short: "Túnel de 3x3 hacia adentro", icon: "textures/items/netherite_pickaxe" },
  { id: "veta", name: "Veta", short: "Todo lo conectado e igual", icon: "textures/items/diamond" },
  { id: "cultivos", name: "Cultivos", short: "Cosecha todo y vuelve a sembrar", icon: "textures/items/diamond_hoe" },
  { id: "bajada", name: "Escalera abajo", short: "Escalera descendente", icon: "textures/items/iron_shovel" },
  { id: "subida", name: "Escalera arriba", short: "Escalera ascendente", icon: "textures/items/gold_shovel" },
];

const FACES = {
  Up: [0, 1, 0],
  Down: [0, -1, 0],
  North: [0, 0, -1],
  South: [0, 0, 1],
  East: [1, 0, 0],
  West: [-1, 0, 0],
};

export const normalOf = (face) => FACES[face] ?? [0, 1, 0];

// Si no hay cara conocida, se asume la cara que mira hacia ti.
export function normalFromView(v) {
  const ax = Math.abs(v.x), ay = Math.abs(v.y), az = Math.abs(v.z);
  if (ay >= ax && ay >= az) return [0, v.y > 0 ? -1 : 1, 0];
  if (ax >= az) return [v.x > 0 ? -1 : 1, 0, 0];
  return [0, 0, v.z > 0 ? -1 : 1];
}

export function horizontal(v) {
  return Math.abs(v.x) >= Math.abs(v.z) ? { x: Math.sign(v.x) || 1, z: 0 } : { x: 0, z: Math.sign(v.z) || 1 };
}

// Agrupa bloques "parecidos": menas normales y de pizarra, troncos de cualquier madera, etc.
export function group(id) {
  const n = id.replace("minecraft:", "").replace("lit_", "").replace(/^deepslate_(.*_ore)$/, "$1");
  const w = n.match(/^(?:stripped_)?(.*)_(?:log|wood|stem|hyphae)$/);
  if (w) return "madera_" + w[1]; // cada tipo de árbol por separado
  if (n.endsWith("_leaves")) return "hojas";
  return n;
}

export const isOre = (id) => id.endsWith("_ore") || id === "minecraft:ancient_debris";

// Veta solo funciona con menas y árboles
export const isVeinable = (id) => isOre(id) || group(id).startsWith("madera_");

export function oreXp(id) {
  const r = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
  if (id.includes("coal_ore")) return r(0, 2);
  if (id.includes("lapis_ore")) return r(2, 5);
  if (id.includes("redstone_ore")) return r(1, 5);
  if (id.includes("diamond_ore") || id.includes("emerald_ore")) return r(3, 7);
  if (id.includes("quartz_ore")) return r(2, 5);
  if (id.includes("nether_gold_ore")) return r(0, 1);
  return 0;
}

export function hueToRgb(h) {
  const f = (n) => {
    const k = (n + h / 60) % 6;
    return 1 - Math.max(0, Math.min(k, 4 - k, 1));
  };
  return { red: f(5), green: f(3), blue: f(1) };
}

// Devuelve la caja que ocupan las posiciones (x1,y1,z1 exclusivos).
export function boundsOf(list) {
  const b = { x0: Infinity, y0: Infinity, z0: Infinity, x1: -Infinity, y1: -Infinity, z1: -Infinity };
  for (const p of list) {
    b.x0 = Math.min(b.x0, p.x); b.y0 = Math.min(b.y0, p.y); b.z0 = Math.min(b.z0, p.z);
    b.x1 = Math.max(b.x1, p.x + 1); b.y1 = Math.max(b.y1, p.y + 1); b.z1 = Math.max(b.z1, p.z + 1);
  }
  return b;
}

export const BOX_MODES = new Set(["area", "cubo", "tunel", "tunel3"]);

/**
 * Calcula qué bloques se romperán.
 * ctx: { origin, normal, view, feetY, limit, canBreak(x,y,z), sameGroup(x,y,z) }
 * El primer elemento siempre es el bloque que golpeaste.
 */
export function plan(modeId, ctx) {
  const { origin: o, normal: n, view, limit, canBreak, sameGroup, feetY } = ctx;
  const out = [{ x: o.x, y: o.y, z: o.z }];
  const seen = new Set([`${o.x},${o.y},${o.z}`]);
  const add = (x, y, z, test = canBreak) => {
    if (out.length >= limit) return false;
    const k = `${x},${y},${z}`;
    if (seen.has(k)) return true;
    seen.add(k);
    if (test(x, y, z)) out.push({ x, y, z });
    return true;
  };

  // ejes del plano perpendicular a la cara
  const axis = n[0] ? 0 : n[1] ? 1 : 2;
  const u = [0, 0, 0], w = [0, 0, 0];
  const others = [0, 1, 2].filter((a) => a !== axis);
  u[others[0]] = 1;
  w[others[1]] = 1;
  const at = (i, j, d) => [
    o.x + u[0] * i + w[0] * j - n[0] * d,
    o.y + u[1] * i + w[1] * j - n[1] * d,
    o.z + u[2] * i + w[2] * j - n[2] * d,
  ];

  if (modeId === "area") {
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) add(...at(i, j, 0));
  } else if (modeId === "cubo") {
    for (let d = -1; d <= 1; d++) for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) add(...at(i, j, d));
  } else if (modeId === "tunel") {
    for (let d = 1; d < 16; d++) if (!add(...at(0, 0, d))) break;
  } else if (modeId === "tunel3") {
    for (let d = 0; d < 8; d++) for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) add(...at(i, j, d));
  } else if (modeId === "veta") {
    const queue = [o];
    for (let q = 0; q < queue.length && out.length < limit; q++) {
      const c = queue[q];
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (let dz = -1; dz <= 1; dz++) {
            if (!dx && !dy && !dz) continue;
            const x = c.x + dx, y = c.y + dy, z = c.z + dz;
            const k = `${x},${y},${z}`;
            if (seen.has(k)) continue;
            seen.add(k);
            if (out.length < limit && sameGroup(x, y, z)) {
              out.push({ x, y, z });
              queue.push({ x, y, z });
            }
          }
    }
  } else if (modeId === "bajada" || modeId === "subida") {
    // Se mide desde tus pies, no desde el bloque golpeado: cada escalón queda libre de 4 bloques de alto
    // (con menos altura el personaje roza el techo y sube y baja más lento).
    const h = horizontal(view);
    const down = modeId === "bajada";
    for (let k = 0; k < 10; k++) {
      const x = o.x + h.x * k, z = o.z + h.z * k;
      const base = down ? feetY - 1 - k : feetY + 1 + k; // altura de los pies en ese escalón
      for (let t = 0; t < ALTO_ESCALERA; t++) add(x, base + t, z);
    }
  }
  return out;
}

// ---------- Modo cultivos ----------

// Cultivos que se cosechan y se vuelven a sembrar. state = propiedad de crecimiento, max = valor maduro.
export const CROPS = {
  "minecraft:wheat": { state: "growth", max: 7, seed: "minecraft:wheat_seeds" },
  "minecraft:carrots": { state: "growth", max: 7, seed: "minecraft:carrot" },
  "minecraft:potatoes": { state: "growth", max: 7, seed: "minecraft:potato" },
  "minecraft:beetroot": { state: "growth", max: 7, seed: "minecraft:beetroot_seeds" },
  "minecraft:nether_wart": { state: "age", max: 3, seed: "minecraft:nether_wart" },
};

/**
 * Busca los cultivos a cosechar alrededor del que golpeaste (siempre a la misma altura).
 * infoAt(x, y, z) -> undefined si no es cultivo, o { mature: boolean }.
 * Salta huecos de 1 bloque (canales de agua, antorchas) para llegar a toda la granja.
 * Devuelve solo los cultivos maduros; el primero es el que golpeaste.
 */
export function planCrops(infoAt, o, limit) {
  const out = [{ x: o.x, y: o.y, z: o.z }];
  const seen = new Set([`${o.x},${o.z}`]);
  const queue = [o];
  let looked = 0;
  for (let q = 0; q < queue.length && out.length < limit && looked < limit * 8; q++) {
    const c = queue[q];
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        const x = c.x + dx, z = c.z + dz;
        const k = `${x},${z}`;
        if (seen.has(k)) continue;
        seen.add(k);
        looked++;
        const info = infoAt(x, o.y, z);
        if (!info) continue;
        queue.push({ x, y: o.y, z });
        if (info.mature && out.length < limit) out.push({ x, y: o.y, z });
      }
    }
  }
  return out;
}

// Quita UNA semilla de la lista de drops (la que se usa para volver a sembrar).
export function takeSeed(loot, seedId) {
  let took = false;
  const kept = [];
  for (const it of loot) {
    if (!took && it.typeId === seedId && it.amount > 0) {
      took = true;
      if (it.amount > 1) {
        it.amount -= 1;
        kept.push(it);
      }
    } else kept.push(it);
  }
  return kept;
}
