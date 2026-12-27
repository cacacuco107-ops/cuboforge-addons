// Vida de gatos (inspirado en el mod Enhanced Cats, version Bedrock con scripts)
// Animo, ronroneo, miedo al clima, gordura, travesuras, calor y pesca.
import { world, system, ItemStack } from "@minecraft/server";

const HEAT_BLOCKS = new Set([
  "minecraft:lava", "minecraft:flowing_lava", "minecraft:fire", "minecraft:soul_fire",
  "minecraft:torch", "minecraft:soul_torch", "minecraft:redstone_torch", "minecraft:unlit_redstone_torch",
  "minecraft:glowstone", "minecraft:lantern", "minecraft:soul_lantern", "minecraft:lit_pumpkin",
  "minecraft:beacon", "minecraft:end_rod", "minecraft:shroomlight", "minecraft:sea_lantern",
  "minecraft:magma", "minecraft:campfire", "minecraft:soul_campfire", "minecraft:lit_furnace",
  "minecraft:lit_blast_furnace", "minecraft:lit_smoker",
]);
const FISH_ITEMS = new Set(["minecraft:cod", "minecraft:salmon", "minecraft:cooked_cod", "minecraft:cooked_salmon"]);
const FOOD_RE = /(cod|salmon|beef|porkchop|chicken|mutton|rabbit|bread|cookie|pie|steak)/;
const FISH_MOBS = ["minecraft:cod", "minecraft:salmon"];

const MOOD_MAX = 100;
const FAT_MAX = 100;

export function initCatLife({ getCfg, allPets, isSitting, notifyNear, addXp }) {
  const lastPet = new Map();     // cooldown de caricias
  const busy = new Map();        // gato -> tick hasta el que esta ocupado (zoomies, afilando, cazando)

  // ---------- utilidades ----------
  const isCat = (e) => { try { return e?.isValid && e.typeId === "minecraft:cat"; } catch { return false; } };
  const getMood = (c) => Number(c.getDynamicProperty("sa_mood") ?? 60);
  const getFat = (c) => Number(c.getDynamicProperty("sa_fat") ?? 0);
  const clamp = (v, max) => Math.max(0, Math.min(max, v));
  const addMood = (c, d) => { try { c.setDynamicProperty("sa_mood", clamp(getMood(c) + d, MOOD_MAX)); } catch {} };
  const addFat = (c, d) => { try { c.setDynamicProperty("sa_fat", clamp(getFat(c) + d, FAT_MAX)); } catch {} };
  const chance = (p) => Math.random() < p;
  const isBusy = (c) => (busy.get(c.id) ?? 0) > system.currentTick;
  const setBusy = (c, ticks) => busy.set(c.id, system.currentTick + ticks);
  const floorPos = (l) => ({ x: Math.floor(l.x), y: Math.floor(l.y), z: Math.floor(l.z) });

  function particle(dim, id, l, dy = 0.6) {
    try { dim.spawnParticle(id, { x: l.x, y: l.y + dy, z: l.z }); } catch {}
  }
  function soundNear(dim, loc, id) {
    try {
      for (const p of dim.getPlayers({ location: loc, maxDistance: 16 })) p.playSound(id, { location: loc });
    } catch {}
  }
  function blockAt(dim, p) { try { return dim.getBlock(p); } catch { return undefined; } }

  // Busca un bloque cercano que cumpla `test`. Devuelve el bloque mas cercano o undefined.
  function findBlock(cat, radius, vr, test) {
    const dim = cat.dimension, o = floorPos(cat.location);
    let best, bestD = Infinity;
    for (let dx = -radius; dx <= radius; dx++)
      for (let dy = -vr; dy <= vr; dy++)
        for (let dz = -radius; dz <= radius; dz++) {
          const b = blockAt(dim, { x: o.x + dx, y: o.y + dy, z: o.z + dz });
          if (!b || b.isAir || !test(b.typeId)) continue;
          const d = dx * dx + dy * dy + dz * dz;
          if (d < bestD) { best = b; bestD = d; }
        }
    return best;
  }

  function outdoors(cat) {
    try {
      const l = floorPos(cat.location);
      const top = cat.dimension.getTopmostBlock({ x: l.x, z: l.z });
      return !top || top.location.y < l.y;
    } catch { return false; }
  }
  function weatherOf(dim) {
    try { return dim.getWeather?.() ?? "Clear"; } catch { return "Clear"; }
  }
  function isNight() {
    try { const t = world.getTimeOfDay(); return t >= 13000 && t <= 23000; } catch { return false; }
  }

  // ---------- texto para el estado (agacharse + mano vacia) ----------
  function moodLabel(m) {
    return m >= 80 ? "Feliz 😸" : m >= 55 ? "Tranquilo 🙂" : m >= 30 ? "Inquieto 😐" : "Gruñón 😾";
  }
  function fatLabel(f) {
    return f >= 70 ? "Gordito 🐷" : f >= 35 ? "Relleno" : "Esbelto";
  }
  const textFn = (cat) => {
    const c = getCfg();
    if (!isCat(cat)) return "";
    let s = "";
    if (c.catMood) s += ` | Ánimo: ${moodLabel(getMood(cat))}`;
    if (c.catFat) s += ` | Peso: ${fatLabel(getFat(cat))}`;
    return s;
  };

  // ---------- interacciones: caricias y comida ----------
  world.afterEvents.playerInteractWithEntity.subscribe((ev) => {
    const { player, target, itemStack } = ev;
    if (!isCat(target)) return;
    try { if (!target.getComponent("minecraft:is_tamed")) return; } catch { return; }
    const c = getCfg();
    if (itemStack && FISH_ITEMS.has(itemStack.typeId)) {
      if (c.catMood) addMood(target, 8);
      if (c.catFat) addFat(target, 5);
      try { addXp?.(target, 1); } catch {}
      particle(target.dimension, "minecraft:heart_particle", target.location, 0.9);
      return;
    }
    if (!itemStack && !player.isSneaking && c.catMood) {
      const last = lastPet.get(target.id) ?? -999;
      if (system.currentTick - last < 40) return;
      lastPet.set(target.id, system.currentTick);
      addMood(target, 3);
      particle(target.dimension, "minecraft:heart_particle", target.location, 0.9);
    }
  });

  // Castigo por dano
  world.afterEvents.entityHurt.subscribe((ev) => {
    if (!getCfg().catMood || !isCat(ev.hurtEntity)) return;
    addMood(ev.hurtEntity, -10);
  });

  // Tamano segun el peso: el gato adulto mide 0.8 y llega a 1.2 con peso 100
  let scaleWarned = false;
  function applyFatScale(cat) {
    try {
      if (cat.getComponent("minecraft:is_baby")) return;
      const sc = cat.getComponent("minecraft:scale");
      if (!sc) throw new Error("sin componente scale");
      const want = Math.round(0.8 * (1 + getFat(cat) * 0.005) * 100) / 100;
      if (Math.abs(sc.value - want) > 0.01) sc.value = want;
    } catch (err) {
      if (!scaleWarned) {
        scaleWarned = true;
        notifyNear(cat, "§c[Eternal Companions] Tu versión del juego no deja cambiar el tamaño del gato por script.");
      }
    }
  }

  // ---------- ciclo principal (cada segundo) ----------
  system.runInterval(() => {
    const c = getCfg();
    if (!c.catMood && !c.catFat && !c.catMischief && !c.catRest && !c.catSteal && !c.catSwat && !c.catScratch) return;
    let cats;
    try { cats = allPets().filter(isCat); } catch { return; }
    const weatherByDim = new Map();

    for (const cat of cats) {
      try {
        const dim = cat.dimension;
        const loc = cat.location;
        const sitting = isSitting(cat);
        const players = dim.getPlayers({ location: loc, maxDistance: 8 });
        const nearest = players[0];
        const near3 = players.find((p) => Math.hypot(p.location.x - loc.x, p.location.z - loc.z) <= 3);

        // ----- Animo -----
        if (c.catMood) {
          let m = getMood(cat);
          if (!weatherByDim.has(dim.id)) weatherByDim.set(dim.id, weatherOf(dim));
          const w = weatherByDim.get(dim.id);
          if (w !== "Clear" && outdoors(cat)) {
            addMood(cat, w === "Thunder" ? -2 : -1);
            if (chance(0.15)) soundNear(dim, loc, "mob.cat.hiss");
            if (w === "Thunder") cat.addEffect("speed", 60, { amplifier: 1, showParticles: false });
          } else if (nearest) {
            addMood(cat, 0.5);
          } else {
            // deriva lenta hacia 50
            if (m > 52) addMood(cat, -0.1); else if (m < 48) addMood(cat, 0.1);
          }
          m = getMood(cat);

          // Efectos de estado
          if (m >= 80) cat.addEffect("speed", 60, { amplifier: 0, showParticles: false });
          if (m <= 20) cat.addEffect("slowness", 60, { amplifier: 0, showParticles: false });

          // Ronroneo: gato feliz cerca de ti te cura un poco
          if (m >= 75 && near3 && chance(0.2)) {
            soundNear(dim, loc, "mob.cat.purr");
            particle(dim, "minecraft:heart_particle", loc, 0.9);
            near3.addEffect("regeneration", 80, { amplifier: 0, showParticles: false });
          }

          // Gato gruñon: arana
          if (c.catScratch && m <= 20 && near3 && chance(0.04)) {
            soundNear(dim, loc, "mob.cat.hiss");
            near3.applyDamage(1, { cause: "entityAttack", damagingEntity: cat });
            addMood(cat, 4);
          }
        }

        // ----- Gordura -----
        if (c.catFat) {
          const f = getFat(cat);
          if (f > 0 && chance(0.04)) addFat(cat, -1);
          applyFatScale(cat);
          if (f >= 70) cat.addEffect("slowness", 60, { amplifier: f >= 90 ? 1 : 0, showParticles: false });
        }

        // ----- Calor: descansa cerca de fuego/antorchas -----
        if (c.catRest && (isNight() || sitting) && chance(0.35)) {
          const heat = findBlock(cat, 3, 2, (id) => HEAT_BLOCKS.has(id));
          if (heat) {
            cat.addEffect("regeneration", 60, { amplifier: 0, showParticles: false });
            if (c.catMood) addMood(cat, 1.5);
            if (chance(0.3)) particle(dim, "minecraft:heart_particle", loc, 0.9);
          }
        }

        if (sitting || isBusy(cat)) continue;

        // ----- Travesuras -----
        if (c.catMischief) {
          // Zoomies: carrera loca cuando hay alguien cerca
          if (nearest && chance(1 / 120)) {
            setBusy(cat, 60);
            cat.addEffect("speed", 80, { amplifier: 2, showParticles: false });
            let n = 0;
            const id = system.runInterval(() => {
              try {
                if (!cat.isValid || n++ >= 8) { system.clearRun(id); return; }
                const a = Math.random() * Math.PI * 2;
                cat.applyImpulse({ x: Math.cos(a) * 0.3, y: n % 3 === 0 ? 0.3 : 0, z: Math.sin(a) * 0.3 });
              } catch { system.clearRun(id); }
            }, 8);
            if (c.catMood) addMood(cat, 3);
            continue;
          }

          // Jugar con items del suelo
          if (chance(1 / 12)) {
            const item = dim.getEntities({ type: "minecraft:item", location: loc, maxDistance: 4 })[0];
            if (item) {
              try {
                const a = Math.random() * Math.PI * 2;
                item.applyImpulse({ x: Math.cos(a) * 0.25, y: 0.2, z: Math.sin(a) * 0.25 });
                if (c.catMood) addMood(cat, 2);
              } catch {}
            }
          }

          // Afilar las unas en troncos
          if (chance(1 / 40)) {
            const log = findBlock(cat, 4, 2, (id) => /_log$|_wood$|_stem$/.test(id) && !id.includes("stripped"));
            if (log) {
              setBusy(cat, 60);
              const lc = { x: log.location.x + 0.5, y: log.location.y, z: log.location.z + 0.5 };
              const side = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dz]) => ({ x: lc.x + dx, y: lc.y, z: lc.z + dz }))
                .find((p) => { const b = blockAt(dim, floorPos(p)); return b?.isAir; });
              if (side) cat.teleport(side, { facingLocation: { x: lc.x, y: lc.y + 0.5, z: lc.z } });
              let n = 0;
              const id = system.runInterval(() => {
                try {
                  if (!cat.isValid || n++ >= 6) { system.clearRun(id); return; }
                  soundNear(dim, lc, "dig.wood");
                  particle(dim, "minecraft:crop_growth_emitter", lc, 0.8);
                } catch { system.clearRun(id); }
              }, 8);
              if (c.catMood) addMood(cat, 5);
              continue;
            }
          }

          // Cazar peces: saltan sobre ellos
          if (chance(1 / 15)) {
            const fish = FISH_MOBS.flatMap((t) => dim.getEntities({ type: t, location: loc, maxDistance: 8 }))[0];
            if (fish && Math.abs(fish.location.y - loc.y) <= 3) {
              setBusy(cat, 40);
              const dx = fish.location.x - loc.x, dz = fish.location.z - loc.z;
              const d = Math.hypot(dx, dz) || 1;
              cat.applyImpulse({ x: (dx / d) * 0.5, y: 0.4, z: (dz / d) * 0.5 });
              system.runTimeout(() => {
                try {
                  if (!cat.isValid || !fish.isValid) return;
                  const a = cat.location, b = fish.location;
                  if (Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) <= 3) {
                    fish.applyDamage(100, { cause: "entityAttack", damagingEntity: cat });
                    if (c.catMood) addMood(cat, 10);
                    if (c.catFat) addFat(cat, 4);
                    try { addXp?.(cat, 2); } catch {}
                    particle(dim, "minecraft:heart_particle", a, 0.9);
                  }
                } catch {}
              }, 12);
              continue;
            }
          }
        }

        // ----- Robar comida -----
        if (c.catSteal && near3 && chance(1 / 45)) {
          const inv = near3.getComponent("inventory")?.container;
          const slot = near3.selectedSlotIndex;
          const held = inv?.getItem(slot);
          if (held && FOOD_RE.test(held.typeId)) {
            if (held.amount > 1) { held.amount -= 1; inv.setItem(slot, held); } else inv.setItem(slot, undefined);
            if (c.catMood) addMood(cat, 6);
            if (c.catFat) addFat(cat, 3);
            soundNear(dim, loc, "random.eat");
            near3.onScreenDisplay.setActionBar("§6🐱 ¡Tu gato te robó comida!");
          }
        }

        // ----- Tirar macetas -----
        if (c.catSwat && chance(1 / 60)) {
          const pot = findBlock(cat, 2, 1, (id) => id === "minecraft:flower_pot");
          if (pot) {
            pot.setType("minecraft:air");
            dim.spawnItem(new ItemStack("minecraft:flower_pot", 1), { x: pot.location.x + 0.5, y: pot.location.y + 0.3, z: pot.location.z + 0.5 });
            soundNear(dim, loc, "dig.stone");
            if (c.catMood) addMood(cat, 4);
          }
        }
      } catch {}
    }
  }, 20);
  return textFn;
}
