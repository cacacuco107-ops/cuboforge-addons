import { world, system, ItemStack, EntityComponentTypes } from "@minecraft/server";
import { ModalFormData } from "@minecraft/server-ui";
import { initCatLife } from "./cat_life.js";

// ================= CONFIG FIJA =================
const PET_TYPES = ["minecraft:wolf", "minecraft:cat"];
const DEFEND_RANGE = 16;
const CREEPER_RANGE = 16;
const BASE_CAT_DAMAGE = 4;
const CAT_COOLDOWN = 20;
const POUNCE_COOLDOWN = 25;
const HEAL_ON_HIT = 2;            // 2 = 1 corazon
const XP_PER_HIT = 1;
const XP_PER_LEVEL = 10;
const MAX_LEVEL = 15;
const WOLF_BITE_MIN = 10;         // un zombi (20 vida) cae en 2 mordidas
const GOLD_HEARTS_AMP = 2;        // absorcion: 3 corazones dorados
const GOLD_HEARTS_TICKS = 1200;

// Armaduras: tier 1..5
const ARMOR_ITEMS = {
  "sa:copper_wolf_armor": 1,
  "sa:stone_wolf_armor": 2,
  "sa:iron_wolf_armor": 3,
  "sa:diamond_wolf_armor": 4,
  "sa:netherite_wolf_armor": 5,
};
const TIER_ITEM = Object.fromEntries(Object.entries(ARMOR_ITEMS).map(([k, v]) => [v, k]));
const TIER_NAMES = ["", "Cobre", "Piedra", "Hierro", "Diamante", "Netherita"];
const TIER_DAMAGE = [0, 3, 4, 6, 8, 10];   // dano extra por armadura (hasta +10)

// ================= CONFIGURACION (libro) =================
const CFG_DEFS = [
  ["wolvesImmortal", "🐺 Lobos inmortales"],
  ["catsImmortal", "🐱 Gatos inmortales"],
  ["wolvesFast", "⚡ Lobos rápidos (zombis en 2 mordidas)"],
  ["levels", "📈 Niveles (más fuertes al pelear)"],
  ["hearts", "❤️ Corazón de regalo al atacar"],
  ["killBoost", "💛 Vida completa y corazones dorados al matar"],
  ["armorSpecial", "🛡️ Armaduras de lobo con ataques especiales"],
  ["stoneLight", "💡 Armadura de piedra ilumina el área"],
  ["catsDefend", "🐱 Gatos te defienden"],
  ["catsCreepers", "💥 Gatos cazan creepers a 16 bloques"],
  ["catMood", "😺 Gatos: ánimo, ronroneo y miedo a la lluvia"],
  ["catFat", "🐟 Gatos: engordan si comen mucho"],
  ["catMischief", "😼 Gatos: zoomies, jugar con items, afilar uñas y cazar peces"],
  ["catRest", "🔥 Gatos: descansan cerca del calor"],
  ["catSteal", "🍖 Gatos: roban comida de tu mano"],
  ["catSwat", "🪴 Gatos: tiran macetas"],
  ["catScratch", "😾 Gato gruñón te araña"],
];
const CFG_OFF_BY_DEFAULT = ["catSteal", "catSwat", "catScratch"];
const CFG_DEFAULT = Object.fromEntries(CFG_DEFS.map(([k]) => [k, !CFG_OFF_BY_DEFAULT.includes(k)]));
let cfgCache = null;

function getCfg() {
  if (cfgCache) return cfgCache;
  let saved = {};
  try { saved = JSON.parse(world.getDynamicProperty("sa_config") ?? "{}"); } catch {}
  cfgCache = { ...CFG_DEFAULT, ...saved };
  return cfgCache;
}
function saveCfg(c) {
  cfgCache = { ...CFG_DEFAULT, ...c };
  try { world.setDynamicProperty("sa_config", JSON.stringify(cfgCache)); } catch {}
}

async function openConfig(player) {
  const cfg = getCfg();
  const form = new ModalFormData().title("§6Eternal Companions");
  for (const [k, label] of CFG_DEFS) form.toggle(label, cfg[k]);
  const res = await form.show(player);
  if (res.canceled || !res.formValues) return;
  const next = {};
  CFG_DEFS.forEach(([k], i) => (next[k] = !!res.formValues[i]));
  saveCfg(next);
  player.sendMessage("§aConfiguración de Eternal Companions guardada.");
}

world.afterEvents.itemUse.subscribe((ev) => {
  if (ev.itemStack?.typeId === "sa:config_book") {
    system.run(() => openConfig(ev.source).catch(() => {}));
  }
});

let catLifeText = () => "";

// ================= ESTADO =================
const catLastAttack = new Map();
const catLastPounce = new Map();
const lightPos = new Map();
let bonusLock = false;

// ================= UTILIDADES =================
function isTamedPet(e) {
  try {
    return !!e && e.isValid && PET_TYPES.includes(e.typeId) && !!e.getComponent("minecraft:is_tamed");
  } catch { return false; }
}
function isSitting(e) { try { return !!e.getComponent("minecraft:is_sitting"); } catch { return false; } }
// Gatos: poderes extra por nivel
const CAT_PERKS = {
  4: "Salto mejorado", 6: "Regeneración", 8: "Visión nocturna",
  10: "Caída lenta", 12: "Regeneración II", 14: "Salto II",
};
function applyCatPerks(pet, lvl) {
  const e = (id, amp) => pet.addEffect(id, 1000000, { amplifier: amp, showParticles: false });
  if (lvl >= 4) e("jump_boost", lvl >= 14 ? 1 : 0);
  if (lvl >= 6) e("regeneration", lvl >= 12 ? 1 : 0);
  if (lvl >= 8) e("night_vision", 0);
  if (lvl >= 10) e("slow_falling", 0);
  if (lvl >= 11) e("resistance", Math.min(2, Math.floor((lvl - 11) / 2)));
}

function isWolf(e) { return e?.typeId === "minecraft:wolf"; }

function getXp(pet) { return Number(pet.getDynamicProperty("sa_xp") ?? 0); }
function levelFromXp(xp) { return Math.min(MAX_LEVEL, 1 + Math.floor(xp / XP_PER_LEVEL)); }
function getLevel(pet) { return getCfg().levels ? levelFromXp(getXp(pet)) : 1; }

function hasVanillaWolfArmor(pet) {
  try {
    const item = pet.getComponent("minecraft:equippable")?.getEquipment("Body");
    return !!item && item.typeId.includes("wolf_armor");
  } catch { return false; }
}

function getTier(pet) {
  if (!isWolf(pet) || !getCfg().armorSpecial) return 0;
  const t = Number(pet.getDynamicProperty("sa_tier") ?? 0);
  if (t > 0) return t;
  // Armadura de lobo normal de vanilla: el poder depende del nivel
  if (hasVanillaWolfArmor(pet)) {
    const lvl = getLevel(pet);
    return lvl >= 13 ? 5 : lvl >= 9 ? 4 : lvl >= 6 ? 3 : lvl >= 3 ? 2 : 1;
  }
  return 0;
}
function rawTier(pet) { return Number(pet.getDynamicProperty("sa_tier") ?? 0); }

// Pone la armadura personalizada en el slot Body para que se dibuje con su textura/geometria
function syncArmorVisual(pet) {
  try {
    if (!isWolf(pet)) return;
    const tier = rawTier(pet);
    if (tier <= 0) return;
    const want = TIER_ITEM[tier];
    const eq = pet.getComponent("minecraft:equippable");
    const bodyId = () => { try { return eq?.getEquipment("Body")?.typeId; } catch { return undefined; } };
    if (bodyId() === want) return;
    const prev = bodyId();
    // 1) API de scripts
    try { eq?.setEquipment("Body", new ItemStack(want, 1)); } catch {}
    // 2) Si el lobo la rechazo, forzar con replaceitem
    if (bodyId() !== want) {
      try { pet.runCommand(`replaceitem entity @s slot.armor.body 0 ${want}`); } catch {}
    }
    // Solo si de verdad se cambio, devolver la armadura de lobo normal
    if (bodyId() === want && prev === "minecraft:wolf_armor") {
      pet.dimension.spawnItem(new ItemStack("minecraft:wolf_armor", 1), pet.location);
    }
  } catch {}
}

function heal(pet, amount) {
  try {
    const h = pet.getComponent(EntityComponentTypes.Health);
    if (!h) return;
    const max = h.effectiveMax;
    h.setCurrentValue(amount === Infinity ? max : Math.min(max, h.currentValue + amount));
  } catch {}
}

function isImmortal(pet) {
  const c = getCfg();
  return isWolf(pet) ? c.wolvesImmortal : c.catsImmortal;
}

function heartParticle(pet) {
  [0, 4, 8].forEach((delay, i) => {
    system.runTimeout(() => {
      try {
        if (!pet.isValid) return;
        const l = pet.location;
        const top = isWolf(pet) ? 1.15 : 0.95;
        pet.dimension.spawnParticle("minecraft:heart_particle", {
          x: l.x + (Math.random() - 0.5) * 0.3,
          y: l.y + top + i * 0.25,
          z: l.z + (Math.random() - 0.5) * 0.3,
        });
      } catch {}
    }, delay);
  });
}

function updateName(pet) {
  try {
    const base = (pet.nameTag ?? "").replace(/^§6\[[^\]]*\] §r/, "");
    const tier = getTier(pet);
    const armor = tier > 0 ? ` | ${TIER_NAMES[tier]}` : "";
    const lv = getCfg().levels ? `Lv.${getLevel(pet)}` : "Mascota";
    const want = `§6[${lv}${armor}] §r${base}`;
    if (pet.nameTag !== want) pet.nameTag = want;
  } catch {}
}

function notifyNear(pet, text, sound) {
  try {
    for (const p of pet.dimension.getPlayers({ location: pet.location, maxDistance: 24 })) {
      p.onScreenDisplay.setActionBar(text);
      if (sound) p.playSound(sound);
    }
  } catch {}
}

function addXp(pet, amount) {
  if (!getCfg().levels) return;
  try {
    const before = levelFromXp(getXp(pet));
    pet.setDynamicProperty("sa_xp", getXp(pet) + amount);
    const after = levelFromXp(getXp(pet));
    if (after > before) {
      if (isImmortal(pet)) heal(pet, Infinity);
      const l = pet.location;
      pet.dimension.spawnParticle("minecraft:totem_particle", { x: l.x, y: l.y + 1, z: l.z });
      notifyNear(pet, `§6¡Tu mascota subió al nivel ${after}!` + (pet.typeId === "minecraft:cat" && CAT_PERKS[after] ? ` §a(${CAT_PERKS[after]})` : ""), "random.levelup");
      updateName(pet);
    }
  } catch {}
}

function petDamage(pet) {
  return BASE_CAT_DAMAGE + getLevel(pet) * 0.6 + TIER_DAMAGE[getTier(pet)];
}

// ================= ATAQUES ESPECIALES DE ARMADURA =================
function aoeHit(pet, center, radius, dmg) {
  try {
    const near = center.dimension.getEntities({ location: center.location, maxDistance: radius });
    for (const e of near) {
      if (e.id === center.id || e.id === pet.id) continue;
      if (e.typeId === "minecraft:player" || isTamedPet(e)) continue;
      if (!e.getComponent(EntityComponentTypes.Health)) continue;
      try { e.applyDamage(dmg, { cause: "entityAttack", damagingEntity: pet }); } catch {}
    }
  } catch {}
}

function knockback(pet, target, power, lift) {
  try {
    const pl = pet.location, tl = target.location;
    const dx = tl.x - pl.x, dz = tl.z - pl.z;
    const d = Math.hypot(dx, dz) || 1;
    target.applyImpulse({ x: (dx / d) * power, y: lift, z: (dz / d) * power });
  } catch {}
}

function petHitEffects(pet, target, vanillaDamage) {
  if (!target?.isValid) return;
  const cfg = getCfg();
  const tier = getTier(pet);
  let extra = 0;

  // Lobos rapidos: cada mordida hace al menos 10 (zombi en 2 mordidas)
  if (isWolf(pet) && cfg.wolvesFast) extra += Math.max(0, WOLF_BITE_MIN - vanillaDamage);
  // Dano extra de la armadura
  extra += TIER_DAMAGE[tier];

  if (extra > 0) {
    bonusLock = true;
    try { target.applyDamage(extra, { cause: "entityAttack", damagingEntity: pet }); } catch {}
    bonusLock = false;
  }
  if (tier <= 0 || !target.isValid) return;

  const loc = target.location;
  const p = (id, dy = 1) => { try { target.dimension.spawnParticle(id, { x: loc.x, y: loc.y + dy, z: loc.z }); } catch {} };
  try {
    switch (tier) {
      case 1: // Cobre: descarga electrica
        target.addEffect("slowness", 60, { amplifier: 1 });
        p("minecraft:electric_spark_particle");
        break;
      case 2: // Piedra: veneno
        target.addEffect("poison", 80, { amplifier: 0 });
        p("minecraft:villager_angry", 1.5);
        break;
      case 3: // Hierro: fuego + XP extra
        target.setOnFire(5, true);
        p("minecraft:basic_flame_particle");
        addXp(pet, 1);
        knockback(pet, target, 0.4, 0.25);
        break;
      case 4: // Diamante: wither + repulsion fuerte + area
        target.addEffect("wither", 60, { amplifier: 1 });
        p("minecraft:sweep_particle");
        knockback(pet, target, 1.1, 0.4);
        bonusLock = true; aoeHit(pet, target, 3, 3); bonusLock = false;
        break;
      case 5: // Netherita: wither + debilidad + explosion visual + area
        target.addEffect("wither", 100, { amplifier: 2 });
        target.addEffect("weakness", 100, { amplifier: 1 });
        target.setOnFire(4, true);
        p("minecraft:huge_explosion_emitter");
        knockback(pet, target, 0.9, 0.35);
        bonusLock = true; aoeHit(pet, target, 4, 5); bonusLock = false;
        break;
    }
  } catch {}
}

// ================= GATOS =================
function getTamedCatsNear(player) {
  try {
    return player.dimension
      .getEntities({ type: "minecraft:cat", location: player.location, maxDistance: DEFEND_RANGE })
      .filter(isTamedPet);
  } catch { return []; }
}
function catsAttack(player, target) {
  if (!getCfg().catsDefend || !target || !target.isValid) return;
  for (const cat of getTamedCatsNear(player)) {
    if (isSitting(cat)) continue;
    const last = catLastAttack.get(cat.id) ?? -999;
    if (system.currentTick - last < CAT_COOLDOWN) continue;
    catLastAttack.set(cat.id, system.currentTick);
    try { target.applyDamage(petDamage(cat), { cause: "entityAttack", damagingEntity: cat }); } catch {}
  }
}
function dist(a, b) {
  const p = a.location, q = b.location;
  return Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);
}

// ================= LOOPS =================
function allPets() {
  const out = [];
  for (const dim of ["overworld", "nether", "the_end"]) {
    try {
      const d = world.getDimension(dim);
      out.push(...d.getEntities({ type: "minecraft:wolf" }), ...d.getEntities({ type: "minecraft:cat" }));
    } catch {}
  }
  return out.filter(isTamedPet);
}

// Efectos permanentes, niveles, nombre
system.runInterval(() => {
  const cfg = getCfg();
  for (const pet of allPets()) {
    try {
      syncArmorVisual(pet);
      const lvl = getLevel(pet);
      const tier = getTier(pet);
      if (isImmortal(pet)) {
        pet.addEffect("resistance", 1000000, { amplifier: 4, showParticles: false });
        pet.addEffect("water_breathing", 1000000, { amplifier: 0, showParticles: false });
        pet.addEffect("fire_resistance", 1000000, { amplifier: 0, showParticles: false });
        if (pet.location.y < -62) {
          const p = pet.dimension.getPlayers({ location: pet.location, closest: 1 })[0];
          if (p) pet.teleport(p.location);
        }
      } else if (tier === 5) {
        pet.addEffect("fire_resistance", 1000000, { amplifier: 0, showParticles: false });
      }
      if (cfg.levels) {
        if (lvl >= 2) pet.addEffect("health_boost", 1000000, { amplifier: Math.floor(lvl / 2) - 1, showParticles: false });
        if (lvl >= 3) pet.addEffect("strength", 1000000, { amplifier: Math.min(4, Math.floor((lvl - 1) / 3)), showParticles: false });
      }
      if (cfg.levels && pet.typeId === "minecraft:cat") applyCatPerks(pet, lvl);
      let speedAmp = cfg.levels && lvl >= 5 ? (lvl >= 8 ? 1 : 0) : -1;
      if (isWolf(pet) && cfg.wolvesFast) speedAmp = Math.max(speedAmp, 1);
      if (speedAmp >= 0) pet.addEffect("speed", 1000000, { amplifier: speedAmp, showParticles: false });
      updateName(pet);
    } catch {}
  }
}, 40);

// Luz de la armadura de piedra
function removeLight(id) {
  const old = lightPos.get(id);
  if (!old) return;
  try {
    const b = world.getDimension(old.dim).getBlock({ x: old.x, y: old.y, z: old.z });
    if (b && b.typeId.includes("light_block")) b.setType("minecraft:air");
  } catch {}
  lightPos.delete(id);
}
system.runInterval(() => {
  const active = new Set();
  if (getCfg().stoneLight) {
    for (const pet of allPets()) {
      if (!isWolf(pet) || getTier(pet) !== 2) continue;
      active.add(pet.id);
      try {
        const l = pet.location;
        const pos = { x: Math.floor(l.x), y: Math.floor(l.y) + 1, z: Math.floor(l.z) };
        const dimId = pet.dimension.id.replace("minecraft:", "");
        const old = lightPos.get(pet.id);
        if (old && old.x === pos.x && old.y === pos.y && old.z === pos.z && old.dim === dimId) continue;
        const block = pet.dimension.getBlock(pos);
        if (!block || !block.isAir) continue;
        removeLight(pet.id);
        try { block.setType("minecraft:light_block_15"); }
        catch { block.setType("minecraft:light_block"); }
        lightPos.set(pet.id, { ...pos, dim: dimId });
      } catch {}
    }
  }
  for (const id of [...lightPos.keys()]) if (!active.has(id)) removeLight(id);
}, 6);

// Gatos cazan creepers: saltan encima y los atacan (los creepers huyen de los gatos,
// por eso el gato da un salto directo hasta ellos)
const catLastMsg = new Map();
system.runInterval(() => {
  if (!getCfg().catsCreepers) return;
  for (const cat of allPets()) {
    if (cat.typeId !== "minecraft:cat" || isSitting(cat)) continue;
    try {
      const creeper = cat.dimension
        .getEntities({ type: "minecraft:creeper", location: cat.location, maxDistance: CREEPER_RANGE })
        .filter((c) => c.isValid && Math.abs(c.location.y - cat.location.y) <= 8)
        .sort((a, b) => dist(cat, a) - dist(cat, b))[0];
      if (!creeper) continue;

      const last = catLastPounce.get(cat.id) ?? -999;
      if (system.currentTick - last < POUNCE_COOLDOWN) continue;
      catLastPounce.set(cat.id, system.currentTick);

      const cl = cat.location, tl = creeper.location;
      const dx = tl.x - cl.x, dz = tl.z - cl.z;
      const d = Math.hypot(dx, dz) || 1;

      // 1) Salto: aterrizar justo al lado del creeper, mirandolo
      if (d > 2) {
        let dest = { x: tl.x - (dx / d) * 1.2, y: tl.y, z: tl.z - (dz / d) * 1.2 };
        try {
          const feet = cat.dimension.getBlock({ x: Math.floor(dest.x), y: Math.floor(dest.y), z: Math.floor(dest.z) });
          const head = cat.dimension.getBlock({ x: Math.floor(dest.x), y: Math.floor(dest.y) + 1, z: Math.floor(dest.z) });
          if (!feet?.isAir || !head?.isAir) dest = { x: tl.x, y: tl.y, z: tl.z };
        } catch { dest = { x: tl.x, y: tl.y, z: tl.z }; }
        try { cat.dimension.spawnParticle("minecraft:basic_smoke_particle", { x: cl.x, y: cl.y + 0.3, z: cl.z }); } catch {}
        cat.teleport(dest, { facingLocation: tl });
        try { cat.applyImpulse({ x: 0, y: 0.35, z: 0 }); } catch {}
      }

      // 2) Aviso a los jugadores cercanos (una vez cada 3 segundos por gato)
      if (system.currentTick - (catLastMsg.get(cat.id) ?? -999) > 60) {
        catLastMsg.set(cat.id, system.currentTick);
        notifyNear(cat, "§6🐱 ¡Tu gato se lanza contra un creeper!", "mob.cat.hiss");
      }

      // 3) Golpe fuerte al caer
      system.runTimeout(() => {
        try {
          if (!cat.isValid || !creeper.isValid) return;
          const dmg = Math.max(petDamage(cat) * 3, 14);
          creeper.applyDamage(dmg, { cause: "entityAttack", damagingEntity: cat });
          const l = creeper.location;
          creeper.dimension.spawnParticle("minecraft:critical_hit_emitter", { x: l.x, y: l.y + 1, z: l.z });
        } catch {}
      }, 4);
    } catch {}
  }
}, 10);

// ================= EVENTOS DE DANO =================
world.afterEvents.entityHurt.subscribe((ev) => {
  if (bonusLock) return;
  const cfg = getCfg();
  const { hurtEntity, damageSource, damage } = ev;
  const attacker = damageSource?.damagingEntity;

  // Mascota herida -> curacion total (inmortal)
  if (isTamedPet(hurtEntity) && isImmortal(hurtEntity)) heal(hurtEntity, Infinity);

  // Mascota ataca un mob
  if (isTamedPet(attacker) && !isTamedPet(hurtEntity) && hurtEntity.typeId !== "minecraft:player") {
    if (cfg.hearts) { heal(attacker, HEAL_ON_HIT); heartParticle(attacker); }
    addXp(attacker, XP_PER_HIT);
    petHitEffects(attacker, hurtEntity, damage);
  }

  // Un mob hiere al jugador -> los gatos defienden
  if (hurtEntity?.typeId === "minecraft:player" && attacker &&
      attacker.typeId !== "minecraft:player" && !isTamedPet(attacker)) {
    catsAttack(hurtEntity, attacker);
  }
  // El jugador ataca un mob -> los gatos ayudan
  if (attacker?.typeId === "minecraft:player" && hurtEntity &&
      hurtEntity.typeId !== "minecraft:player" && !isTamedPet(hurtEntity)) {
    catsAttack(attacker, hurtEntity);
  }
});

// Mascota mata un mob -> vida completa + corazones dorados
world.afterEvents.entityDie.subscribe((ev) => {
  try {
    const killer = ev.damageSource?.damagingEntity;
    if (!getCfg().killBoost || !isTamedPet(killer)) return;
    heal(killer, Infinity);
    killer.addEffect("absorption", GOLD_HEARTS_TICKS, { amplifier: GOLD_HEARTS_AMP, showParticles: false });
    const l = killer.location;
    killer.dimension.spawnParticle("minecraft:totem_particle", { x: l.x, y: l.y + 1, z: l.z });
  } catch {}
});

// ================= INTERACCION: ARMADURA Y STATS =================
world.afterEvents.playerInteractWithEntity.subscribe((ev) => {
  const { player, target, itemStack } = ev;
  if (!isTamedPet(target)) return;

  // Ver stats: agachado y mano vacia
  if (!itemStack) {
    if (!player.isSneaking) return;
    const tier = getTier(target);
    const lvl = getLevel(target);
    const xp = getXp(target);
    const next = lvl >= MAX_LEVEL ? "MAX" : `${xp % XP_PER_LEVEL}/${XP_PER_LEVEL}`;
    const armor = isWolf(target) ? (tier > 0 ? ` | Armadura: ${TIER_NAMES[tier]} (+${TIER_DAMAGE[tier]} daño)` : " | sin armadura") : catLifeText(target);
    player.onScreenDisplay.setActionBar(`§6Nivel ${lvl} §r| XP ${next}${armor}`);
    return;
  }

  // Equipar armadura de lobo personalizada
  const newTier = ARMOR_ITEMS[itemStack.typeId];
  if (!newTier) return;
  if (!isWolf(target)) {
    player.onScreenDisplay.setActionBar("§cEsta armadura es solo para lobos");
    return;
  }
  const oldTier = rawTier(target);
  if (newTier <= oldTier) {
    player.onScreenDisplay.setActionBar("§cTu lobo ya tiene una armadura igual o mejor");
    return;
  }
  try {
    target.setDynamicProperty("sa_tier", newTier);
    // Consumir la armadura de la mano
    const inv = player.getComponent("inventory").container;
    const slot = player.selectedSlotIndex;
    const cur = inv.getItem(slot);
    if (cur) {
      if (cur.amount > 1) { cur.amount -= 1; inv.setItem(slot, cur); }
      else inv.setItem(slot, undefined);
    }
    // Devolver la armadura anterior
    if (oldTier > 0) target.dimension.spawnItem(new ItemStack(TIER_ITEM[oldTier], 1), target.location);
    // Visual: poner la armadura personalizada en el cuerpo del lobo
    syncArmorVisual(target);
    updateName(target);
    const l = target.location;
    target.dimension.spawnParticle("minecraft:totem_particle", { x: l.x, y: l.y + 1, z: l.z });
    player.playSound("random.anvil_use");
    player.onScreenDisplay.setActionBar(`§aArmadura de ${TIER_NAMES[newTier]} equipada (+${TIER_DAMAGE[newTier]} daño)`);
  } catch {}
});

// Vida de gatos
catLifeText = initCatLife({ getCfg, allPets, isSitting, notifyNear, addXp });
