import { world, system, ItemStack } from "@minecraft/server";

const VERSION = "1.1.1";

// bloque: [objeto crudo que suelta, resultado fundido]
const ORES = {
  "minecraft:iron_ore": ["minecraft:raw_iron", "minecraft:iron_ingot"],
  "minecraft:deepslate_iron_ore": ["minecraft:raw_iron", "minecraft:iron_ingot"],
  "minecraft:gold_ore": ["minecraft:raw_gold", "minecraft:gold_ingot"],
  "minecraft:deepslate_gold_ore": ["minecraft:raw_gold", "minecraft:gold_ingot"],
  "minecraft:copper_ore": ["minecraft:raw_copper", "minecraft:copper_ingot"],
  "minecraft:deepslate_copper_ore": ["minecraft:raw_copper", "minecraft:copper_ingot"],
  "minecraft:ancient_debris": ["minecraft:ancient_debris", "minecraft:netherite_scrap"],
};
const RAW_TO_COOKED = {};
for (const [raw, cooked] of Object.values(ORES)) RAW_TO_COOKED[raw] = cooked;

// Avisa en el chat si algo falla (una vez por error) para poder diagnosticar
const reported = new Set();
function report(where, e) {
  const msg = String(e?.message ?? e);
  if (reported.has(where + msg)) return;
  reported.add(where + msg);
  try { world.sendMessage(`§c[Self-cooking] error en ${where}: ${msg}`); } catch {}
}

function hasSilk(item) {
  try { return !!item?.getComponent("minecraft:enchantable")?.hasEnchantment("silk_touch"); } catch { return false; }
}

let lastSound = -10;
function cookSound(dimension, loc, player) {
  if (system.currentTick - lastSound < 4) return;
  lastSound = system.currentTick;
  try {
    if (player) {
      player.playSound("block.furnace.lit", { volume: 1.5 });
      player.playSound("random.fizz", { volume: 0.6 });
    } else {
      dimension.playSound("block.furnace.lit", loc, { volume: 1.5 });
      dimension.playSound("random.fizz", loc, { volume: 0.6 });
    }
  } catch {}
}

// Mensaje al entrar al mundo: si no lo ves, el pack no está cargando
world.afterEvents.playerSpawn.subscribe((ev) => {
  if (!ev.initialSpawn) return;
  system.runTimeout(() => {
    try { ev.player.sendMessage(`§6[Self-cooking of minerals] §av${VERSION} activo`); } catch {}
  }, 60);
});

// ---------- 1) Minado normal: cocina lo que cae al suelo ----------
world.afterEvents.playerBreakBlock.subscribe((ev) => {
  try {
    const ore = ORES[ev.brokenBlockPermutation.type.id];
    if (!ore || hasSilk(ev.itemStackBeforeBreak)) return;
    const [raw, cooked] = ore;
    const { x, y, z } = ev.block.location;
    const center = { x: x + 0.5, y: y + 0.5, z: z + 0.5 };
    const dimension = ev.dimension;
    system.run(() => {
      try {
        const drops = dimension.getEntities({ type: "minecraft:item", location: center, maxDistance: 2 });
        for (const drop of drops) {
          const stack = drop.getComponent("minecraft:item")?.itemStack;
          if (stack?.typeId !== raw) continue;
          const position = drop.location;
          drop.remove();
          dimension.spawnItem(new ItemStack(cooked, stack.amount), position);
          cookSound(dimension, position);
        }
      } catch (e) { report("minado", e); }
    });
  } catch (e) { report("minado", e); }
});

// ---------- 2) Vetas: zonas donde se acaba de minar una mena ----------
let zones = [];
const sessions = new Map(); // jugador -> { until, snap }

function countRaw(player) {
  const counts = {};
  const inv = player.getComponent("minecraft:inventory")?.container;
  if (!inv) return counts;
  for (let i = 0; i < inv.size; i++) {
    const it = inv.getItem(i);
    if (it && RAW_TO_COOKED[it.typeId]) counts[it.typeId] = (counts[it.typeId] ?? 0) + it.amount;
  }
  return counts;
}

world.beforeEvents.playerBreakBlock.subscribe((ev) => {
  try {
    const ore = ORES[ev.block.typeId];
    if (!ore || hasSilk(ev.itemStack)) return;
    const now = system.currentTick;
    zones = zones.filter((z) => z.until >= now);
    const { x, y, z } = ev.block.location;
    zones.push({ raw: ore[0], cooked: ore[1], x, y, z, dim: ev.block.dimension.id, until: now + 100 });
    sessions.set(ev.player.id, { until: now + 200, snap: countRaw(ev.player) });
  } catch (e) { report("zona", e); }
});

world.afterEvents.entitySpawn.subscribe(({ entity }) => {
  try {
    if (zones.length === 0 || !entity.isValid || entity.typeId !== "minecraft:item") return;
    const stack = entity.getComponent("minecraft:item")?.itemStack;
    if (!stack) return;
    const p = entity.location;
    const now = system.currentTick;
    const zone = zones.find((z) =>
      z.until >= now && z.raw === stack.typeId && z.dim === entity.dimension.id &&
      Math.hypot(p.x - z.x, p.y - z.y, p.z - z.z) <= 32
    );
    if (!zone) return;
    const dimension = entity.dimension;
    entity.remove();
    dimension.spawnItem(new ItemStack(zone.cooked, stack.amount), p);
    cookSound(dimension, p);
  } catch (e) { report("veta", e); }
});

// ---------- 3) Addons que meten los drops directo al inventario (ej. Titan Breaker) ----------
function takeFromInventory(inv, typeId, n) {
  for (let i = 0; i < inv.size && n > 0; i++) {
    const it = inv.getItem(i);
    if (!it || it.typeId !== typeId) continue;
    const take = Math.min(it.amount, n);
    n -= take;
    if (take === it.amount) inv.setItem(i, undefined);
    else { it.amount -= take; inv.setItem(i, it); }
  }
  return n === 0;
}

system.runInterval(() => {
  if (sessions.size === 0) return;
  const now = system.currentTick;
  let players;
  try { players = world.getAllPlayers(); } catch (e) { report("inventario", e); return; }
  for (const [id, s] of sessions) {
    const player = players.find((p) => p.id === id);
    if (!player || now > s.until) { sessions.delete(id); continue; }
    try {
      const inv = player.getComponent("minecraft:inventory")?.container;
      if (!inv) continue;
      const counts = countRaw(player);
      let cooked = false;
      for (const [raw, n] of Object.entries(counts)) {
        const before = Math.min(s.snap[raw] ?? 0, n);
        const gained = n - before;
        s.snap[raw] = before;
        if (gained <= 0) continue;
        if (!takeFromInventory(inv, raw, gained)) continue;
        const left = inv.addItem(new ItemStack(RAW_TO_COOKED[raw], gained));
        if (left) player.dimension.spawnItem(left, player.location);
        cooked = true;
      }
      for (const raw of Object.keys(s.snap)) if (!(raw in counts)) s.snap[raw] = 0;
      if (cooked) {
        s.until = now + 60;
        cookSound(player.dimension, player.location, player);
      }
    } catch (e) { report("inventario", e); }
  }
}, 2);
