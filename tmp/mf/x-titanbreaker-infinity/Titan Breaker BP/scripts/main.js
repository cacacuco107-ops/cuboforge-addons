// TITAN BREAKER ∞ - minado en área + equipo infinito
// Agáchate y pica: rompes varios bloques a la vez.

import {
  world,
  system,
  ItemStack,
  MolangVariableMap,
  GameMode,
  InputMode,
  EnchantmentType,
  EnchantmentTypes,
  EasingType,
  EquipmentSlot,
  CommandPermissionLevel,
  CustomCommandStatus,
} from "@minecraft/server";
import { ActionFormData, FormCancelationReason } from "@minecraft/server-ui";
import { abrirWaypoints } from "./waypoints.js";
import { abrirComandos } from "./comandos.js";
import { abrirXray } from "./xray.js";
import { abrirChunks } from "./chunks.js";
import { abrirBasurero } from "./basurero.js";
import { iniciarAjustes } from "./ajustes.js";
import { abrirHud, mostrar } from "./hud.js";
import { autoEnchant } from "./autoenchant.js";
import { isSortable, sortBlock, lookedContainer, sortNearby, sortInventory } from "./ordenar.js";
import { MODES, BOX_MODES, plan, planCrops, takeSeed, CROPS, normalOf, normalFromView, group, isOre, isVeinable, oreXp, hueToRgb, boundsOf } from "./shapes.js";

const KEY = "titan:cfg";
const LIMITS = [32, 64, 128, 256, 512];
const ACTS = ["sneak", "always", "off"];
const ACT_NAME = { sneak: "Al agacharte", always: "Siempre", off: "Apagado" };
const ACT_DESC = { sneak: "Solo si estás agachado", always: "Sin necesidad de agacharte", off: "Titan Breaker no hace nada" };
const DEFAULTS = { mode: "area", act: "sneak", silk: false, pickup: true, protect: true, preview: true, limit: 64, infinite: true, zoom: true, zlv: 2, autoench: true, autosort: false, seen: false };
const SLICE = 16; // bloques por tick, para no trabar el juego
const REACH = 6;
const PREVIEW_CAP = 128;

const BLOCKED = new Set(
  [
    "bedrock", "barrier", "command_block", "chain_command_block", "repeating_command_block", "structure_block",
    "structure_void", "jigsaw", "end_portal_frame", "end_portal", "end_gateway", "portal", "allow", "deny",
    "border_block", "reinforced_deepslate", "moving_block", "mob_spawner", "trial_spawner", "vault", "fire",
    "soul_fire", "invisible_bedrock", "bed",
  ].map((s) => "minecraft:" + s)
);

// Armadura que se repara sola (el inventario se revisa aparte)
const WORN = [EquipmentSlot.Head, EquipmentSlot.Chest, EquipmentSlot.Legs, EquipmentSlot.Feet, EquipmentSlot.Offhand];

const working = new Set();
const cfgs = new Map();
const preview = new Map();
const menuAt = new Map();
const mineAt = new Map();
const skipSlot = new Map();
let clock = 0;
let particlesOk = true;

// ---------- Ajustes ----------

function cfg(p) {
  let c = cfgs.get(p.id);
  if (c) return c;
  c = { ...DEFAULTS };
  try {
    const raw = p.getDynamicProperty(KEY);
    if (typeof raw === "string") Object.assign(c, JSON.parse(raw));
  } catch {}
  if (!MODES.some((m) => m.id === c.mode)) c.mode = DEFAULTS.mode;
  if (!LIMITS.includes(c.limit)) c.limit = DEFAULTS.limit;
  if (!ACTS.includes(c.act)) c.act = DEFAULTS.act;
  cfgs.set(p.id, c);
  return c;
}

function save(p, c) {
  cfgs.set(p.id, c);
  preview.delete(p.id);
  try {
    p.setDynamicProperty(KEY, JSON.stringify(c));
  } catch {}
}

const modeOf = (id) => MODES.find((m) => m.id === id) ?? MODES[0];
const active = (p, c) => c.act === "always" || (c.act === "sneak" && p.isSneaking);
const say = (p, t) => {
  try {
    mostrar(p, t);
  } catch {}
};

// ---------- Sin neblina en el Nether (refuerzo) ----------
// Si otro pack pisa la neblina por bioma, esto la fuerza con /fog mientras estés en el Nether.

const FOG_TAG = "titan_sinniebla";
const FOG_NETHER = "titan:sinniebla_forzado_nether";
const fogOn = new Set();

function fogSync(p, force = false) {
  if (!p.isValid) return;
  const inNether = p.dimension.id === "minecraft:nether";
  if (!force && inNether === fogOn.has(p.id)) return;
  try {
    p.runCommand(`fog @s remove ${FOG_TAG}`);
  } catch {}
  if (inNether) {
    try {
      p.runCommand(`fog @s push ${FOG_NETHER} ${FOG_TAG}`);
    } catch {}
    fogOn.add(p.id);
  } else fogOn.delete(p.id);
}

// ---------- Herramientas y bloques ----------

function toolKind(item) {
  if (!item) return undefined;
  for (const k of ["pickaxe", "axe", "shovel"]) {
    try {
      if (item.hasTag("minecraft:is_" + k)) return k;
    } catch {}
  }
  const id = item.typeId;
  if (id.endsWith("_pickaxe")) return "pickaxe";
  if (id.endsWith("_axe")) return "axe";
  if (id.endsWith("_shovel")) return "shovel";
  return undefined;
}

const isHoe = (item) => !!item && item.typeId.endsWith("_hoe");

// Información de un cultivo (o undefined si el bloque no es un cultivo)
function cropInfo(b) {
  try {
    if (!b || !b.isValid) return undefined;
    const d = CROPS[b.typeId];
    if (!d) return undefined;
    const v = b.permutation.getState(d.state);
    return typeof v === "number" ? { ...d, mature: v >= d.max } : undefined;
  } catch {
    return undefined;
  }
}

const blockAt = (dim, x, y, z) => {
  try {
    return dim.getBlock({ x, y, z });
  } catch {
    return undefined;
  }
};

function canBreak(b) {
  if (!b || !b.isValid || b.isAir || b.isLiquid) return false;
  const id = b.typeId;
  if (BLOCKED.has(id) || id.startsWith("minecraft:light_block") || id.endsWith("_door") || id.endsWith("_bed")) return false;
  try {
    if (b.getComponent("minecraft:inventory")) return false; // nunca cofres, barriles, hornos...
  } catch {}
  return true;
}

function enchLevel(item, id) {
  try {
    return item?.getComponent("minecraft:enchantable")?.getEnchantment(id)?.level ?? 0;
  } catch {
    return 0;
  }
}

function planFor(p, dim, origin, typeId, normal, c, limit) {
  if (c.mode === "cultivos") return planCrops((x, y, z) => cropInfo(blockAt(dim, x, y, z)), origin, limit);
  const g0 = group(typeId);
  return plan(c.mode, {
    origin,
    normal,
    view: p.getViewDirection(),
    feetY: Math.floor(p.location.y),
    limit,
    canBreak: (x, y, z) => canBreak(blockAt(dim, x, y, z)),
    sameGroup: (x, y, z) => {
      const b = blockAt(dim, x, y, z);
      return canBreak(b) && group(b.typeId) === g0;
    },
  });
}

// ---------- Equipo infinito (automático) ----------
// Armadura puesta + cualquier herramienta o arma del inventario: se reparan solas, nunca se rompen.

function keepInfinite(p) {
  try {
    const inv = p.getComponent("minecraft:inventory")?.container;
    if (inv) {
      for (let i = 0; i < inv.size; i++) {
        const it = inv.getItem(i);
        const d = it?.getComponent("minecraft:durability");
        if (d && d.damage > 0) {
          d.damage = 0;
          inv.setItem(i, it);
        }
      }
    }
    const eq = p.getComponent("minecraft:equippable");
    if (eq) {
      for (const slot of WORN) {
        const it = eq.getEquipment(slot);
        const d = it?.getComponent("minecraft:durability");
        if (d && d.damage > 0) {
          d.damage = 0;
          eq.setEquipment(slot, it);
        }
      }
    }
  } catch {}
}

// ---------- Romper en área ----------

world.beforeEvents.playerBreakBlock.subscribe((ev) => {
  try {
    const { player, block, itemStack } = ev;
    mineAt.set(player.id, system.currentTick);
    const c = cfg(player);
    if (c.mode === "cultivos") {
      // Con cualquier objeto en la mano (azada, o nada): cosecha todo lo maduro y vuelve a sembrar
      if (!active(player, c) || working.has(player.id) || !cropInfo(block)?.mature) return;
      const l = block.location;
      const cropJobData = { pos: { x: l.x, y: l.y, z: l.z }, dimId: block.dimension.id };
      ev.cancel = true;
      system.run(() => startCropJob(player, cropJobData));
      return;
    }
    if (!toolKind(itemStack)) return;
    if (!active(player, c) || working.has(player.id) || !canBreak(block)) return;
    if (c.mode === "veta" && !isVeinable(block.typeId)) return; // Veta: solo menas y árboles
    if (c.protect && !c.infinite) {
      const d = itemStack.getComponent("minecraft:durability");
      if (d && d.maxDurability - d.damage <= 1) {
        system.run(() => say(player, "§eTu herramienta está por romperse. Titan Breaker se pausa."));
        return;
      }
    }
    let normal;
    try {
      const hit = player.getBlockFromViewDirection({ maxDistance: REACH + 2, includeLiquidBlocks: false });
      const l = block.location;
      if (hit && hit.block.location.x === l.x && hit.block.location.y === l.y && hit.block.location.z === l.z)
        normal = normalOf(hit.face);
    } catch {}
    const view = player.getViewDirection();
    const job = {
      pos: { x: block.location.x, y: block.location.y, z: block.location.z },
      typeId: block.typeId,
      normal: normal ?? normalFromView(view),
      slot: player.selectedSlotIndex,
      toolId: itemStack.typeId,
      dimId: block.dimension.id,
    };
    ev.cancel = true;
    system.run(() => startJob(player, job));
  } catch {}
});

function startCropJob(p, job) {
  if (!p.isValid) return;
  const dim = p.dimension;
  if (dim.id !== job.dimId) return;
  const gm = p.getGameMode();
  if (gm === GameMode.Adventure || gm === GameMode.Spectator) return;
  if (!cropInfo(blockAt(dim, job.pos.x, job.pos.y, job.pos.z))?.mature) return;
  const c = cfg(p);
  const list = planFor(p, dim, job.pos, "", [0, 1, 0], c, c.limit);
  working.add(p.id);
  preview.delete(p.id);
  system.runJob(cropJob(p, dim, list, c, gm === GameMode.Creative));
}

// Cosecha cada cultivo maduro, entrega los drops (con Fortuna si la azada la tiene) y lo vuelve a sembrar.
function* cropJob(p, dim, list, c, creative) {
  const ltm = world.getLootTableManager();
  const rules = world.gameRules;
  const dropsWere = rules.doTileDrops;
  const pending = [];
  try {
    for (let i = 0; i < list.length; i += SLICE) {
      if (!p.isValid) break;
      const tool = p.getComponent("minecraft:inventory")?.container?.getItem(p.selectedSlotIndex); // puede ser la mano vacía
      rules.doTileDrops = false;
      try {
        for (let k = i; k < Math.min(i + SLICE, list.length); k++) {
          const pos = list[k];
          const info = cropInfo(blockAt(dim, pos.x, pos.y, pos.z));
          if (!info || !info.mature) continue;
          const b = blockAt(dim, pos.x, pos.y, pos.z);
          const sprout = b.permutation.withState(info.state, 0); // el mismo cultivo, recién sembrado
          let loot = [];
          if (!creative) {
            try {
              loot = ltm.generateLootFromBlock(b, tool) ?? [];
            } catch {}
            loot = takeSeed(loot, info.seed); // la semilla de la resiembra sale de lo cosechado
          }
          dim.runCommand(`setblock ${pos.x} ${pos.y} ${pos.z} air destroy`);
          try {
            blockAt(dim, pos.x, pos.y, pos.z)?.setPermutation(sprout);
          } catch {}
          if (dropsWere) for (const it of loot) stackInto(pending, it);
        }
      } finally {
        rules.doTileDrops = dropsWere;
      }
      yield;
    }
  } catch (e) {
    console.warn("[TitanBreaker] cultivos: " + e);
  } finally {
    working.delete(p.id);
    finish(p, dim, pending, 0, list[0], c, undefined);
  }
}

function startJob(p, job) {
  if (!p.isValid) return;
  const dim = p.dimension;
  if (dim.id !== job.dimId) return;
  const o = blockAt(dim, job.pos.x, job.pos.y, job.pos.z);
  if (!o || o.typeId !== job.typeId) return;
  const gm = p.getGameMode();
  if (gm === GameMode.Adventure || gm === GameMode.Spectator) return;
  const c = cfg(p);
  if (c.mode === "veta" && !isVeinable(job.typeId)) return;
  const list = planFor(p, dim, job.pos, job.typeId, job.normal, c, c.limit);
  working.add(p.id);
  preview.delete(p.id);
  system.runJob(breakJob(p, dim, list, job, c, gm === GameMode.Creative));
}

function* breakJob(p, dim, list, job, c, creative) {
  const ltm = world.getLootTableManager();
  const rules = world.gameRules;
  const dropsWere = rules.doTileDrops;
  const pending = [];
  let xp = 0;
  let stop;
  try {
    for (let i = 0; i < list.length && !stop; i += SLICE) {
      if (!p.isValid) break;
      const inv = p.getComponent("minecraft:inventory")?.container;
      if (!inv) break;
      const tool = inv.getItem(job.slot);
      if (!tool || tool.typeId !== job.toolId) break; // cambió de herramienta
      let used = false;
      let broke = false;
      rules.doTileDrops = false; // los drops los calculamos nosotros con tu herramienta
      try {
        for (let k = i; k < Math.min(i + SLICE, list.length); k++) {
          const pos = list[k];
          const b = blockAt(dim, pos.x, pos.y, pos.z);
          if (!canBreak(b)) continue;
          let loot = [];
          if (!creative) {
            let base;
            try {
              base = ltm.generateLootFromBlock(b, tool);
            } catch {}
            if (base === undefined && k !== 0) continue; // tu herramienta no sirve para este bloque
            const realSilk = enchLevel(tool, "silk_touch") > 0;
            const silk = c.silk && base !== undefined && isOre(b.typeId) && !realSilk;
            loot = silk ? silkLoot(ltm, b, tool) : base ?? [];
            const r = wear(tool, c);
            if (r === "stop") {
              stop = "protect";
              break;
            }
            used = true;
            if (base !== undefined && !silk && !realSilk) xp += oreXp(b.typeId);
            broke = r === "broke";
          }
          dim.runCommand(`setblock ${pos.x} ${pos.y} ${pos.z} air destroy`);
          if (dropsWere) for (const it of loot) stackInto(pending, it);
          if (broke) {
            stop = "broke";
            break;
          }
        }
      } finally {
        rules.doTileDrops = dropsWere;
      }
      if (broke) inv.setItem(job.slot, undefined);
      else if (used) inv.setItem(job.slot, tool);
      if (stop) break;
      yield;
    }
  } catch (e) {
    console.warn("[TitanBreaker] " + e);
  } finally {
    working.delete(p.id);
    finish(p, dim, pending, xp, list[0], c, stop);
  }
}

// Desgaste con Irrompibilidad. Con equipo infinito no se gasta nada.
function wear(tool, c) {
  if (c.infinite) return "ok";
  const d = tool.getComponent("minecraft:durability");
  if (!d) return "ok";
  const left = d.maxDurability - d.damage;
  if (c.protect && left <= 1) return "stop";
  if (Math.random() < 1 / (enchLevel(tool, "unbreaking") + 1)) {
    if (left <= 1) return "broke";
    d.damage += 1;
  }
  return "ok";
}

function silkLoot(ltm, b, tool) {
  try {
    const t = tool.clone();
    const en = t.getComponent("minecraft:enchantable");
    if (en) {
      try {
        if (en.hasEnchantment("fortune")) en.removeEnchantment("fortune");
      } catch {}
      en.addEnchantment({ type: EnchantmentTypes.get("silk_touch") ?? new EnchantmentType("silk_touch"), level: 1 });
      const l = ltm.generateLootFromBlock(b, t);
      if (l && l.length) return l;
    }
  } catch {}
  try {
    return [new ItemStack(b.typeId.replace("minecraft:lit_", "minecraft:"), 1)];
  } catch {
    return [];
  }
}

function stackInto(list, item) {
  for (const s of list) {
    if (s.amount < s.maxAmount && s.isStackableWith(item)) {
      const move = Math.min(s.maxAmount - s.amount, item.amount);
      s.amount += move;
      if (move === item.amount) return;
      item.amount -= move;
    }
  }
  list.push(item);
}

function finish(p, dim, pending, xp, origin, c, stop) {
  const at = { x: origin.x + 0.5, y: origin.y + 0.5, z: origin.z + 0.5 };
  if (!p.isValid) {
    for (const it of pending) dim.spawnItem(it, at);
    return;
  }
  if (pending.length) {
    if (c.pickup) {
      const inv = p.getComponent("minecraft:inventory")?.container;
      for (const it of pending) {
        const left = inv ? inv.addItem(it) : it;
        if (left) dim.spawnItem(left, p.location);
      }
      p.playSound("random.pop", { volume: 0.5, pitch: 1.3 });
    } else {
      for (const it of pending) dim.spawnItem(it, at);
    }
  }
  mineAt.set(p.id, system.currentTick);
  if (xp > 0) p.addExperience(xp);
  if (stop === "protect") say(p, "§eTu herramienta casi se rompe. Repárala para seguir.");
  if (stop === "broke") p.playSound("random.break");
}

// ---------- Vista previa ----------

function previewFor(p) {
  const c = cfg(p);
  let held;
  try {
    held = p.getComponent("minecraft:equippable")?.getEquipment(EquipmentSlot.Mainhand);
  } catch {}
  if ((!toolKind(held) && c.mode !== "cultivos") || !active(p, c) || working.has(p.id)) {
    preview.delete(p.id);
    return;
  }
  const m = modeOf(c.mode);
  const tag = c.silk ? "  §d[Seda]" : "";
  const hit = p.getBlockFromViewDirection({ maxDistance: REACH, includeLiquidBlocks: false, includePassableBlocks: c.mode === "cultivos" });
  if (!hit || !canBreak(hit.block)) {
    preview.delete(p.id);
    if (clock % 8 === 0) say(p, `§l§b${m.name}§r§7  apunta a un bloque${tag}`);
    return;
  }
  if (c.mode === "veta" && !isVeinable(hit.block.typeId)) {
    preview.delete(p.id);
    if (clock % 8 === 0) say(p, `§l§b${m.name}§r§7  solo menas y árboles${tag}`);
    return;
  }
  if (c.mode === "cultivos" && !cropInfo(hit.block)?.mature) {
    preview.delete(p.id);
    if (clock % 8 === 0) say(p, `§l§b${m.name}§r§7  apunta a un cultivo maduro${tag}`);
    return;
  }
  const b = hit.block;
  const l = b.location;
  const h = p.getViewDirection();
  const key = `${b.dimension.id}|${l.x},${l.y},${l.z}|${hit.face}|${c.mode}|${c.limit}|${Math.sign(h.x)},${Math.sign(h.z)}|${b.typeId}`;
  let v = preview.get(p.id);
  if (!v || v.key !== key || clock - v.at >= 40) {
    const cap = Math.min(c.limit, PREVIEW_CAP);
    const list = planFor(p, b.dimension, l, b.typeId, normalOf(hit.face), c, cap);
    const count = list.length >= cap && c.limit > cap ? cap + "+" : String(list.length);
    v = { key, at: clock, count, points: c.preview ? pointsFor(c.mode, list) : [] };
    preview.set(p.id, v);
  }
  if (clock % 4 === 0) {
    say(p, `§l§b${m.name}§r  §f${v.count} §7bloques${tag}`);
    if (c.preview && particlesOk) drawPoints(p, v.points);
  }
}

// Modos de caja: contorno de la caja. Veta y escaleras: un punto sobre cada bloque.
function pointsFor(modeId, list) {
  const pts = [];
  if (BOX_MODES.has(modeId)) {
    const b = boundsOf(list);
    const xs = [b.x0, b.x1], ys = [b.y0, b.y1], zs = [b.z0, b.z1];
    for (const y of ys) for (const z of zs) for (let x = b.x0; x <= b.x1; x++) pts.push({ x, y, z });
    for (const x of xs) for (const z of zs) for (let y = b.y0; y <= b.y1; y++) pts.push({ x, y, z });
    for (const x of xs) for (const y of ys) for (let z = b.z0; z <= b.z1; z++) pts.push({ x, y, z });
  } else {
    for (const q of list.slice(0, 60)) pts.push({ x: q.x + 0.5, y: q.y + 1.02, z: q.z + 0.5 });
  }
  return pts;
}

function drawPoints(p, pts) {
  const maps = new Array(12);
  try {
    for (const q of pts) {
      const bucket = Math.floor(((clock * 6 + (q.x + q.y + q.z) * 20) % 360 + 360) % 360 / 30) % 12;
      let m = maps[bucket];
      if (!m) {
        m = new MolangVariableMap();
        m.setColorRGB("variable.color", hueToRgb(bucket * 30));
        maps[bucket] = m;
      }
      p.spawnParticle("titan:spark", q, m);
    }
  } catch (e) {
    particlesOk = false; // si falta el resource pack, no insiste
    console.warn("[TitanBreaker] partículas: " + e);
  }
}

// ---------- Menús ----------

function askMenu(p) {
  const now = system.currentTick;
  if (now - (menuAt.get(p.id) ?? -100) < 15) return;
  menuAt.set(p.id, now);
  system.run(() => openMain(p));
}

// El menú ya no se abre con las herramientas: solo con el objeto Ajustes o con /titan:panel
world.afterEvents.entityHitBlock.subscribe((ev) => {
  if (ev.damagingEntity?.typeId === "minecraft:player") mineAt.set(ev.damagingEntity.id, system.currentTick);
});

async function ask(p, form, again, tries) {
  const r = await form.show(p);
  if (r.canceled) {
    if (r.cancelationReason === FormCancelationReason.UserBusy && tries < 10) system.runTimeout(() => again(tries + 1), 10);
    return undefined;
  }
  return r.selection;
}

async function openMain(p, tries = 0) {
  if (!p.isValid) return;
  const c = cfg(p);
  const f = new ActionFormData()
    .title("§l§bTITAN BREAKER §6∞")
    .body(`Modo: §l${modeOf(c.mode).name}§r   Menas: §l${c.silk ? "Toque de seda" : "Normal"}§r\nActivación: ${ACT_NAME[c.act]}`);
  for (const m of MODES) {
    const on = m.id === c.mode;
    f.button(`${on ? "§2§l» " : ""}${m.name}${on ? " «" : ""}\n§r§8${m.short}`, m.icon);
  }
  f.button(`§5Menas: §l${c.silk ? "Toque de seda" : "Normal"}\n§r§8Toca para cambiar`, "textures/items/diamond");
  f.button("§bWaypoints\n§r§8Guarda lugares y vuelve a ellos", "textures/items/compass_item");
  f.button("§6Ordenar\n§r§8Cofres, barriles, shulkers e inventario", "textures/items/hopper");
  f.button("§cBasurero\n§r§8Elige qué objetos eliminar", "textures/items/cauldron");
  f.button("§eEjecutar comandos\n§r§8Escribe comandos y mira tu historial", "textures/items/book_writable");
  f.button("§dX-Ray\n§r§8Ve menas y cofres tras las paredes", "textures/items/spyglass");
  f.button("§aChunks\n§r§8Bordes y chunks de slime", "textures/items/slimeball");
  f.button("§eHUD y barras\n§r§8Vida, coordenadas, durabilidad", "textures/items/clock_item");
  f.button("Ajustes\n§8Activación, límite y más", "textures/items/redstone_dust");
  f.button("¿Cómo se usa?\n§8Guía rápida", "textures/items/book_normal");
  const s = await ask(p, f, (t) => openMain(p, t), tries);
  if (s === undefined) return;
  const n = MODES.length;
  if (s < n) {
    c.mode = MODES[s].id;
    save(p, c);
    p.playSound("random.click");
    say(p, `§aModo: §l${MODES[s].name}`);
  } else if (s === n) {
    c.silk = !c.silk;
    save(p, c);
    p.playSound("random.orb", { pitch: c.silk ? 1.5 : 0.8 });
    return openMain(p);
  } else if (s === n + 1) return abrirWaypoints(p);
  else if (s === n + 2) return openOrdenar(p);
  else if (s === n + 3) return abrirBasurero(p, () => openMain(p));
  else if (s === n + 4) return abrirComandos(p);
  else if (s === n + 5) return abrirXray(p);
  else if (s === n + 6) return abrirChunks(p);
  else if (s === n + 7) return abrirHud(p);
  else if (s === n + 8) return openSettings(p);
  else return openHelp(p);
}

async function openOrdenar(p, tries = 0) {
  if (!p.isValid) return;
  const c = cfg(p);
  const f = new ActionFormData()
    .title("§l§6Ordenar")
    .body("Junta las pilas iguales y ordena: primero herramientas y armaduras, luego todo por nombre.\n§8Hornos, alambiques y crafters no se tocan.")
    .button("§lContenedor que miro\n§r§8Cofre, barril, shulker, tolva...", "textures/items/minecart_chest")
    .button("§lContenedores cercanos\n§r§8Todos en 6 bloques a tu alrededor", "textures/items/hopper")
    .button("§lMi inventario\n§r§8Sin tocar tu barra rápida", "textures/items/leather_chestplate")
    .button(`Ordenar al abrir: ${c.autosort ? "§2§lSí" : "§4§lNo"}\n§r§8Se ordena solo cada contenedor que abres`)
    .button("« Volver");
  const s = await ask(p, f, (t) => openOrdenar(p, t), tries);
  if (s === undefined) return;
  if (s === 0) {
    const b = lookedContainer(p);
    if (b && sortBlock(b)) {
      p.playSound("random.click", { pitch: 1.4 });
      say(p, "§6§lOrdenado§r §f¡Contenedor listo!");
    } else say(p, "§eApunta a un cofre, barril o shulker (a menos de 6 bloques) antes de abrir el menú");
  } else if (s === 1) {
    const n = sortNearby(p);
    if (n) p.playSound("random.click", { pitch: 1.4 });
    say(p, n ? `§6§lOrdenado§r §f${n} contenedor(es) cerca de ti` : "§eNo hay contenedores a 6 bloques");
  } else if (s === 2) {
    if (sortInventory(p)) {
      p.playSound("random.click", { pitch: 1.4 });
      say(p, "§6§lOrdenado§r §fTu inventario está listo");
    }
  } else if (s === 3) {
    c.autosort = !c.autosort;
    save(p, c);
    p.playSound("random.click");
    return openOrdenar(p);
  } else return openMain(p);
}

async function openSettings(p, tries = 0) {
  if (!p.isValid) return;
  const c = cfg(p);
  const yn = (v) => (v ? "§2§lSí" : "§4§lNo");
  const f = new ActionFormData()
    .title("§lAjustes")
    .body("Toca una opción para cambiarla.")
    .button(`Activación: §1§l${ACT_NAME[c.act]}\n§r§8${ACT_DESC[c.act]}`)
    .button(`Recoger al inventario: ${yn(c.pickup)}\n§r§8Lo que rompes entra a tu inventario`)
    .button(`Proteger herramienta: ${yn(c.protect)}\n§r§8Se detiene antes de romperla`)
    .button(`Vista previa: ${yn(c.preview)}\n§r§8Contorno de lo que vas a romper`)
    .button(`Límite: §1§l${c.limit} bloques\n§r§8Menos bloques = menos lag`)
    .button(`Equipo infinito: ${yn(c.infinite)}\n§r§8Armadura puesta y herramientas del inventario`)
    .button(`Zoom (agacharte 2 veces): ${yn(c.zoom)}\n§r§8Se quita saltando 2 veces. Rueda del mouse = nivel (PC)`)
    .button(`Auto encantar: ${yn(c.autoench)}\n§r§8El objeto en tu mano se encanta al máximo`)
    .button("« Volver");
  const s = await ask(p, f, (t) => openSettings(p, t), tries);
  if (s === undefined) return;
  if (s === 0) c.act = ACTS[(ACTS.indexOf(c.act) + 1) % ACTS.length];
  else if (s === 1) c.pickup = !c.pickup;
  else if (s === 2) c.protect = !c.protect;
  else if (s === 3) c.preview = !c.preview;
  else if (s === 4) c.limit = LIMITS[(LIMITS.indexOf(c.limit) + 1) % LIMITS.length];
  else if (s === 5) c.infinite = !c.infinite;
  else if (s === 6) c.zoom = !c.zoom;
  else if (s === 7) c.autoench = !c.autoench;
  else return openMain(p);
  save(p, c);
  p.playSound("random.click");
  return openSettings(p);
}

async function openHelp(p, tries = 0) {
  if (!p.isValid) return;
  const f = new ActionFormData()
    .title("§l¿Cómo se usa?")
    .body(
      [
        "§l1.§r Toma un §lpico§r, §lhacha§r o §lpala§r.",
        "§l2.§r §lAgáchate y pica§r: se rompen todos los bloques del modo elegido.",
        "§l3.§r Menú: usa el objeto §lAjustes§r (engranaje) de tu inventario, o §l/titan:panel§r.",
        "§l4.§r En PC: §lagáchate + rueda del mouse§r cambia de modo.",
        "§l5.§r El contorno de colores muestra lo que se va a romper.",
        "",
        "§lConsejos",
        "- Modo §lVeta§r + hacha = talas el árbol completo.",
        "- §lToque de seda§r hace que las menas salgan como bloque.",
        "- Si se traba, baja el §lLímite§r en Ajustes.",
        "- §bEquipo infinito§r: tu armadura puesta y tus herramientas del inventario nunca se rompen.",
        "- §lVeta§r solo funciona con menas y árboles.",
        "- §6Ordenar§r: en el menú, o §l/titan:ordenar§r mirando un cofre. Con \"Ordenar al abrir\" se ordena solo al abrirlo.",
        "- §bAjustes§r: el objeto con engranaje de tu inventario abre este menú. No se puede tirar ni perder; si lo pierdes, vuelve solo.",
        "- §cBasurero§r: en el menú o con §l/titan:basurero§r. Marca lo que quieras eliminar y confirma. Tu armadura puesta y el Control no se tocan.",
        "- §dAuto encantar§r: lo que tengas en la mano se encanta al máximo. Se apaga en Ajustes.",
        "- §lCultivos§r: agachado, golpea un cultivo maduro (trigo, zanahoria, papa, remolacha, verruga) y se cosecha toda la granja y se vuelve a sembrar. Usa una azada para tener Fortuna.",
        "- §bZoom§r: §lagáchate 2 veces§r seguidas para acercar y §lsalta 2 veces§r para quitarlo. En PC, la rueda del mouse ajusta el nivel.",
        "- §aChunks§r: en el menú o con §l/titan:chunks§r. Dibuja los bordes del chunk (amarillo = el tuyo, naranja = cada 16 de altura) y marca en verde los chunks de slime del Overworld. Los slimes aparecen bajo Y=40.",
        "- §bWaypoints§r: usa el §lControl§r o §l/titan:waypoints§r. Comandos: §l/titan:comandos§r.",
      ].join("\n")
    )
    .button("« Volver");
  const s = await ask(p, f, (t) => openHelp(p, t), tries);
  if (s === 0) return openMain(p);
}

// ---------- PC: agachado + rueda cambia de modo ----------

world.afterEvents.playerHotbarSelectedSlotChange.subscribe((ev) => {
  try {
    const { player: p, previousSlotSelected: prev, newSlotSelected: next } = ev;
    if (skipSlot.get(p.id) === next) {
      skipSlot.delete(p.id);
      return;
    }
    if (zoomOn.has(p.id) && p.inputInfo.lastInputModeUsed === InputMode.KeyboardAndMouse) {
      let dz = next - prev;
      if (dz === 8) dz = -1;
      else if (dz === -8) dz = 1;
      if (Math.abs(dz) === 1) {
        skipSlot.set(p.id, prev);
        p.selectedSlotIndex = prev; // la casilla no cambia mientras haces zoom
        zoomStep(p, -dz); // rueda arriba = más zoom
        return;
      }
    }
    if (!p.isSneaking) return;
    const input = p.inputInfo.lastInputModeUsed;
    if (input !== InputMode.KeyboardAndMouse && input !== InputMode.Gamepad) return;
    const c = cfg(p);
    if (c.act === "off") return;
    const inv = p.getComponent("minecraft:inventory")?.container;
    const prevItem = inv?.getItem(prev);
    if (!toolKind(prevItem) && !isHoe(prevItem)) return;
    let d = next - prev;
    if (d === 8) d = -1;
    else if (d === -8) d = 1;
    if (Math.abs(d) !== 1) return;
    skipSlot.set(p.id, prev);
    p.selectedSlotIndex = prev;
    const i = MODES.findIndex((m) => m.id === c.mode);
    c.mode = MODES[(i + d + MODES.length) % MODES.length].id;
    save(p, c);
    p.playSound("random.click");
    say(p, `§aModo: §l${modeOf(c.mode).name}`);
  } catch {}
});

// ---------- Zoom: agáchate 2 veces ----------
// Doble agachado = zoom. Doble salto lo quita. En PC, la rueda del mouse ajusta el nivel.

const ZOOM_FOV = [55, 40, 30, 20, 10, 5]; // grados de campo de visión (menos = más cerca)
const DOUBLE_TAP = 10; // ticks máximos entre un agachado y el siguiente (0,5 s)
const DOUBLE_JUMP = 14; // ticks máximos entre un salto y el siguiente
const zoomOn = new Set();
const sneakPrev = new Map();
const lastTap = new Map();
const jumpPrev = new Map();
const lastJump = new Map();
let zoomSupported = true;

// Cambia el campo de visión. fov indefinido = volver al normal.
function setFov(p, fov) {
  const cam = p.camera;
  if (!cam || typeof cam.setFov !== "function") {
    zoomSupported = false;
    return false;
  }
  try {
    const easeOptions = { easeTime: 0.2, easeType: EasingType.Linear };
    if (fov === undefined) {
      try {
        cam.setFov({ easeOptions });
      } catch {
        cam.setFov();
      }
    } else {
      cam.setFov({ fov, easeOptions });
    }
    return true;
  } catch (e) {
    console.warn("[TitanBreaker] zoom: " + e);
    return false;
  }
}

function zoomApply(p) {
  if (!zoomSupported) {
    say(p, "§eTu versión de Minecraft no permite el zoom");
    return;
  }
  const c = cfg(p);
  if (setFov(p, ZOOM_FOV[c.zlv])) {
    zoomOn.add(p.id);
    say(p, `§b§lZoom §r§f${c.zlv + 1}/${ZOOM_FOV.length}  §8(salta 2 veces para quitarlo)`);
  } else if (!zoomSupported) {
    say(p, "§eTu versión de Minecraft no permite el zoom");
  }
}

function zoomReset(p, quiet) {
  const was = zoomOn.delete(p.id);
  if (!was && quiet) return;
  setFov(p, undefined);
  if (was && !quiet) say(p, "§7Zoom desactivado");
}

function zoomStep(p, d) {
  const c = cfg(p);
  const n = Math.max(0, Math.min(ZOOM_FOV.length - 1, c.zlv + d));
  if (n === c.zlv) return;
  c.zlv = n;
  save(p, c);
  zoomApply(p);
}

// Se revisa cada tick. Sin zoom: dos agachados rápidos lo activan. Con zoom: dos saltos rápidos lo quitan.
function pollZoom(p) {
  const sneaking = p.isSneaking;
  const jumping = p.isJumping;
  const wasSneaking = sneakPrev.get(p.id) ?? false;
  const wasJumping = jumpPrev.get(p.id) ?? false;
  sneakPrev.set(p.id, sneaking);
  jumpPrev.set(p.id, jumping);
  const now = system.currentTick;

  if (!cfg(p).zoom) {
    if (zoomOn.has(p.id)) zoomReset(p);
    return;
  }

  if (zoomOn.has(p.id)) {
    lastTap.delete(p.id);
    if (!jumping || wasJumping) return;
    const last = lastJump.get(p.id);
    if (last !== undefined && now - last <= DOUBLE_JUMP) {
      lastJump.delete(p.id);
      zoomReset(p);
    } else {
      lastJump.set(p.id, now);
    }
    return;
  }

  lastJump.delete(p.id);
  if (!sneaking || wasSneaking) return;
  const last = lastTap.get(p.id);
  if (last !== undefined && now - last <= DOUBLE_TAP) {
    lastTap.delete(p.id);
    zoomApply(p);
  } else {
    lastTap.set(p.id, now);
  }
}

// Con "Ordenar al abrir" activo, cada cofre/barril/shulker que abres se ordena solo.
world.afterEvents.playerInteractWithBlock.subscribe((ev) => {
  try {
    if (!ev.isFirstEvent || !cfg(ev.player).autosort || !isSortable(ev.block)) return;
    const b = ev.block;
    const pl = ev.player;
    // Se espera a que el cofre ya esté abierto en tu pantalla; ordenarlo mientras se abre lo desincroniza
    system.runTimeout(() => {
      try {
        if (b.isValid && pl.isValid) sortBlock(b);
      } catch {}
    }, 12);
  } catch {}
});

// ---------- Inicio, comandos y ciclo principal ----------

iniciarAjustes(askMenu); // objeto "Ajustes" que abre el menú y no se pierde


world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  system.runTimeout(() => fogSync(player, true), 20);
  if (!initialSpawn) {
    zoomReset(player, true); // al reaparecer se quita el zoom
    return;
  }
  system.runTimeout(() => {
    if (!player.isValid) return;
    const c = cfg(player);
    if (c.seen) return;
    c.seen = true;
    save(player, c);
    player.onScreenDisplay.setTitle("§l§bTITAN BREAKER §6∞", {
      subtitle: "§fAgáchate y pica para devastar",
      fadeInDuration: 10,
      stayDuration: 70,
      fadeOutDuration: 15,
    });
    player.sendMessage("§l§bTITAN BREAKER §6∞");
    player.sendMessage("§f- §eAgáchate y pica§f con pico, hacha o pala para romper en área.");
    player.sendMessage("§f- §eUsa el objeto Ajustes§f (engranaje) de tu inventario para abrir el menú (o §e/titan:panel§f).");
    player.sendMessage("§f- §bEquipo infinito§f: tu armadura y tus herramientas nunca se rompen.");
    player.sendMessage("§f- Waypoints: §e/titan:waypoints§f. Ejecutar comandos: §e/titan:comandos§f.");
    player.sendMessage("§f- §bZoom§f: agáchate 2 veces para acercar, salta 2 veces para quitarlo.");
    player.sendMessage("§f- §dAuto encantar§f: lo que tengas en la mano se encanta al máximo.");
  }, 80);
});

world.afterEvents.playerLeave.subscribe(({ playerId }) => {
  for (const m of [cfgs, preview, menuAt, mineAt, skipSlot, sneakPrev, lastTap, jumpPrev, lastJump]) m.delete(playerId);
  zoomOn.delete(playerId);
  fogOn.delete(playerId);
  working.delete(playerId);
});

system.beforeEvents.startup.subscribe((ev) => {
  try {
    ev.customCommandRegistry.registerCommand(
      { name: "titan:panel", description: "Abre el menú de Titan Breaker", permissionLevel: CommandPermissionLevel.Any, cheatsRequired: false },
      (origin) => {
        const p = origin.sourceEntity ?? origin.initiator;
        if (p?.typeId === "minecraft:player") system.run(() => openMain(p));
        return { status: CustomCommandStatus.Success };
      }
    );
  } catch {}
  try {
    ev.customCommandRegistry.registerCommand(
      { name: "titan:basurero", description: "Elige qué objetos de tu inventario quieres eliminar", permissionLevel: CommandPermissionLevel.Any, cheatsRequired: false },
      (origin) => {
        const p = origin.sourceEntity ?? origin.initiator;
        if (p?.typeId === "minecraft:player") system.run(() => abrirBasurero(p, undefined));
        return { status: CustomCommandStatus.Success };
      }
    );
  } catch {}
  try {
    ev.customCommandRegistry.registerCommand(
      { name: "titan:ordenar", description: "Ordena el contenedor al que miras (o tu inventario)", permissionLevel: CommandPermissionLevel.Any, cheatsRequired: false },
      (origin) => {
        const p = origin.sourceEntity ?? origin.initiator;
        if (p?.typeId === "minecraft:player") {
          system.run(() => {
            const b = lookedContainer(p);
            if (b && sortBlock(b)) say(p, "§6§lOrdenado§r §f¡Contenedor listo!");
            else if (sortInventory(p)) say(p, "§6§lOrdenado§r §fTu inventario está listo");
          });
        }
        return { status: CustomCommandStatus.Success };
      }
    );
  } catch {}
});

world.afterEvents.worldLoad.subscribe(() => {
  system.runInterval(() => {
    for (const p of world.getAllPlayers()) {
      try {
        if (cfg(p).autoench) autoEnchant(p);
      } catch {}
    }
  }, 10);
  system.runInterval(() => {
    for (const p of world.getAllPlayers()) {
      try {
        pollZoom(p);
      } catch {}
    }
  }, 1);
  system.runInterval(() => {
    clock += 2;
    for (const p of world.getAllPlayers()) {
      try {
        previewFor(p);
      } catch {}
    }
  }, 2);
  system.runInterval(() => {
    for (const p of world.getAllPlayers()) if (cfg(p).infinite) keepInfinite(p);
  }, 5);
  system.runInterval(() => {
    for (const p of world.getAllPlayers()) {
      try {
        fogSync(p);
      } catch {}
    }
  }, 10);
});
