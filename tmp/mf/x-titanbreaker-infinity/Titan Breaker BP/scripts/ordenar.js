// TITAN BREAKER ∞ - ordenar cofres, barriles, shulkers y demás contenedores

// Solo contenedores donde el orden no importa. Hornos, alambiques, crafters, etc. NO se tocan
// porque cada espacio tiene una función (entrada, combustible, resultado...).
const EXTRA = new Set(["hopper", "dropper", "dispenser"]);

export function isSortable(b) {
  try {
    if (!b || !b.isValid) return false;
    const id = b.typeId.replace("minecraft:", "");
    if (!(id.includes("chest") || id.includes("barrel") || id.includes("shulker_box") || EXTRA.has(id))) return false;
    return !!b.getComponent("minecraft:inventory")?.container;
  } catch {
    return false;
  }
}

const isEnchanted = (it) => {
  try {
    return (it.getComponent("minecraft:enchantable")?.getEnchantments().length ?? 0) > 0;
  } catch {
    return false;
  }
};
const hasDurability = (it) => {
  try {
    return !!it.getComponent("minecraft:durability");
  } catch {
    return false;
  }
};

// Herramientas, armas y armaduras primero; después todo lo demás por nombre.
// Dentro de lo mismo: encantados primero, y las pilas más grandes antes.
function compare(a, b) {
  const ra = hasDurability(a) ? 0 : 1;
  const rb = hasDurability(b) ? 0 : 1;
  if (ra !== rb) return ra - rb;
  if (a.typeId !== b.typeId) return a.typeId < b.typeId ? -1 : 1;
  const ea = isEnchanted(a) ? 0 : 1;
  const eb = isEnchanted(b) ? 0 : 1;
  if (ea !== eb) return ea - eb;
  if (a.amount !== b.amount) return b.amount - a.amount;
  return (a.nameTag ?? "") < (b.nameTag ?? "") ? -1 : 1;
}

/**
 * Junta las pilas iguales y ordena los espacios [from, to) de un contenedor.
 * Devuelve cuántas pilas quedaron.
 */
export function sortRange(container, from = 0, to = container.size) {
  const items = [];
  for (let i = from; i < to; i++) {
    const it = container.getItem(i);
    if (it) items.push(it);
  }
  const merged = [];
  for (const it of items) {
    let rest = it.amount;
    for (const m of merged) {
      if (rest <= 0) break;
      if (m.amount < m.maxAmount && m.isStackableWith(it)) {
        const move = Math.min(m.maxAmount - m.amount, rest);
        m.amount += move;
        rest -= move;
      }
    }
    if (rest > 0) {
      if (rest !== it.amount) it.amount = rest;
      merged.push(it);
    }
  }
  merged.sort(compare);
  // Solo se escribe lo que cambia. Reescribir todo (aunque ya esté ordenado) desincroniza
  // el cofre abierto y hace que los objetos que sacas "regresen".
  for (let k = 0; k < to - from; k++) {
    const want = merged[k];
    const cur = container.getItem(from + k);
    if (!want && !cur) continue;
    try {
      if (want && cur && cur.typeId === want.typeId && cur.amount === want.amount && cur.isStackableWith(want)) continue;
    } catch {}
    container.setItem(from + k, want); // los sobrantes quedan vacíos
  }
  return merged.length;
}

export function sortBlock(b) {
  if (!isSortable(b)) return false;
  try {
    sortRange(b.getComponent("minecraft:inventory").container);
    return true;
  } catch {
    return false;
  }
}

// El contenedor al que apunta el jugador (o undefined)
export function lookedContainer(p, reach = 6) {
  try {
    const hit = p.getBlockFromViewDirection({ maxDistance: reach, includeLiquidBlocks: false, includePassableBlocks: false });
    return hit && isSortable(hit.block) ? hit.block : undefined;
  } catch {
    return undefined;
  }
}

// Todos los contenedores en un cubo alrededor del jugador. Devuelve cuántos ordenó.
export function sortNearby(p, radius = 6) {
  const dim = p.dimension;
  const o = p.location;
  const cx = Math.floor(o.x), cy = Math.floor(o.y), cz = Math.floor(o.z);
  const done = new Set(); // los cofres dobles se cuentan una sola vez
  let n = 0;
  for (let x = cx - radius; x <= cx + radius; x++)
    for (let y = cy - radius; y <= cy + radius; y++)
      for (let z = cz - radius; z <= cz + radius; z++) {
        let b;
        try {
          b = dim.getBlock({ x, y, z });
        } catch {
          continue;
        }
        if (!isSortable(b)) continue;
        const container = b.getComponent("minecraft:inventory").container;
        if (container.size === 54) {
          // cofre doble: si su otra mitad ya se ordenó, no se repite
          if ([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => done.has(`${b.typeId}|${x + dx},${y},${z + dz}`))) continue;
          done.add(`${b.typeId}|${x},${y},${z}`);
        }
        if (sortBlock(b)) n++;
      }
  return n;
}

// Tu inventario sin la barra rápida (espacios 9 a 35)
export function sortInventory(p) {
  const inv = p.getComponent("minecraft:inventory")?.container;
  if (!inv) return false;
  sortRange(inv, 9, inv.size);
  return true;
}
