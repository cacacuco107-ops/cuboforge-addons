import { world, system, InputButton, ButtonState, EquipmentSlot } from "@minecraft/server";

const DISTANCIA = 0.9; // qué tan cerca (en bloques) se activa
const FUERZA = 0.52; // impulso vertical (un salto normal es 0.42)

function hayCercaOMuro(player) {
  const { x, y, z } = player.location;
  for (const dx of [-DISTANCIA, 0, DISTANCIA]) {
    for (const dz of [-DISTANCIA, 0, DISTANCIA]) {
      try {
        const bloque = player.dimension.getBlock({
          x: Math.floor(x + dx),
          y: Math.floor(y + 0.25),
          z: Math.floor(z + dz),
        });
        const id = bloque?.typeId ?? "";
        if (id.endsWith("_fence") || id.endsWith("_wall")) return true;
      } catch {
        // zona sin cargar o fuera del mundo
      }
    }
  }
  return false;
}

const enSuelo = new Map(); // estado del tick anterior

// segundos de agarre según el pico
const PICOS = { wooden: 3, stone: 5, golden: 4, copper: 6, iron: 9, diamond: 15, netherite: 25 };
const estados = new Map();

const pulsa = (p, boton) => p.inputInfo.getButtonState(boton) === ButtonState.Pressed;
const equipo = (p, slot) => p.getComponent("minecraft:equippable")?.getEquipment(slot)?.typeId ?? "";

function estadoDe(p) {
  if (!estados.has(p.id)) estados.set(p.id, { usado: 0, ancla: null, gancho: null, volando: false, salto: false, seguro: 0 });
  return estados.get(p.id);
}

function hayPared(p, pos) {
  for (const [dx, dz] of [[0.6, 0], [-0.6, 0], [0, 0.6], [0, -0.6]]) {
    for (const dy of [0.2, 1.2]) {
      try {
        const b = p.dimension.getBlock({ x: Math.floor(pos.x + dx), y: Math.floor(pos.y + dy), z: Math.floor(pos.z + dz) });
        if (b && !b.isAir && !b.isLiquid) return true;
      } catch {}
    }
  }
  return false;
}

// Gancho: clic para lanzarlo al bloque que miras
world.afterEvents.itemUse.subscribe(({ source: p, itemStack }) => {
  if (itemStack.typeId !== "titan:gancho") return;
  const golpe = p.getBlockFromViewDirection({ maxDistance: 96 });
  if (!golpe) return p.onScreenDisplay.setActionBar("§cEl gancho no alcanza");
  const b = golpe.block.location;
  const e = estadoDe(p);
  e.gancho = { x: b.x + 0.5, y: b.y + 1.2, z: b.z + 0.5, ticks: 140, edad: 0, quieto: 0 };
  e.ancla = null;
  p.playSound("random.bow");
  p.onScreenDisplay.setActionBar("§6¡Enganchado!");
});

function tirarGancho(p, e) {
  const o = p.location, g = e.gancho;
  const d = { x: g.x - o.x, y: g.y - o.y, z: g.z - o.z };
  const dist = Math.hypot(d.x, d.y, d.z);
  const vel = p.getVelocity();
  g.quieto = ++g.edad > 8 && Math.hypot(vel.x, vel.y, vel.z) < 0.08 ? g.quieto + 1 : 0;
  if (dist < 1.5 || g.quieto > 8 || --g.ticks <= 0 || pulsa(p, InputButton.Sneak)) { e.gancho = null; return; }
  const v = Math.min(1.8, dist / 4 + 0.3) / dist;
  p.applyKnockback({ x: d.x * v, z: d.z * v }, d.y * v + 0.1);
  dibujarCuerda(p, e, g);
}

function quitarCuerda(e) {
  try { e.cuerda?.remove(); } catch {}
  e.cuerda = null;
}

function dibujarCuerda(p, e, g) {
  const o = p.location, f = p.getViewDirection();
  const n = Math.hypot(f.x, f.z) || 1;
  const mano = { x: o.x - f.z / n * 0.3, y: o.y + 1.1, z: o.z + f.x / n * 0.3 };
  const dx = g.x - mano.x, dy = g.y - mano.y, dz = g.z - mano.z;
  try {
    if (!e.cuerda?.isValid) e.cuerda = p.dimension.spawnEntity("titan:cuerda", mano);
    else e.cuerda.teleport(mano);
    e.cuerda.setProperty("titan:largo", Math.min(128, Math.hypot(dx, dy, dz) * Math.min(1, g.edad / 4)));
    e.cuerda.setProperty("titan:giro", Math.atan2(-dx, dz) * 180 / Math.PI);
    e.cuerda.setProperty("titan:incl", -Math.atan2(dy, Math.hypot(dx, dz)) * 180 / Math.PI);
  } catch {
    quitarCuerda(e);
  }
}

// Pico: agáchate en el aire junto a una pared; salta para trepar
function agarrar(p, e) {
  const pico = equipo(p, EquipmentSlot.Mainhand).match(/^minecraft:(\w+)_pickaxe$/);
  const max = pico ? (PICOS[pico[1]] ?? 0) * 20 : 0;
  const quiere = max > 0 && pulsa(p, InputButton.Sneak) && !p.isOnGround && e.usado < max;
  if (!quiere || !hayPared(p, e.ancla ?? p.location)) { e.ancla = null; return false; }
  if (!e.ancla) { e.ancla = { ...p.location }; p.playSound("hit.stone"); }
  if (pulsa(p, InputButton.Jump)) {
    const arriba = { ...e.ancla, y: e.ancla.y + 0.12 };
    if (hayPared(p, arriba)) e.ancla = arriba;
    else {
      const f = p.getViewDirection();
      const n = Math.hypot(f.x, f.z) || 1;
      p.applyKnockback({ x: 0.4 * f.x / n, z: 0.4 * f.z / n }, 0.55);
      e.ancla = null;
      return true;
    }
  }
  p.teleport(e.ancla);
  e.usado++;
  p.onScreenDisplay.setActionBar(`§eAgarre: ${Math.ceil((max - e.usado) / 20)} s`);
  return true;
}

// Alas: salta en el aire para volar; vuelve a tocar el suelo para parar
function volar(p, e, nuevoSalto) {
  if (equipo(p, EquipmentSlot.Chest) !== "titan:alas") { e.volando = false; return false; }
  if (nuevoSalto && !e.volando && !p.isOnGround) {
    e.volando = true;
    e.altura = p.location.y + 0.5;
    e.ticks = 0;
    e.toque = -99;
    p.playSound("mob.enderdragon.flap");
  }
  else if (nuevoSalto && e.volando) {
    if (e.ticks - (e.toque ?? -99) <= 7) { e.volando = false; e.toque = -99; return false; }
    e.toque = e.ticks;
  }
  if (!e.volando) return false;
  if (++e.ticks > 10 && p.isOnGround) { e.volando = false; return false; }

  if (pulsa(p, InputButton.Jump)) e.altura = Math.min(e.altura + 0.4, p.location.y + 1.2);
  const bajar = pulsa(p, InputButton.Sneak) || p.isSneaking;
  const picada = p.getViewDirection().y < -0.6 && p.inputInfo.getMovementVector().y > 0;
  if (bajar || picada) e.altura = p.location.y;
  const vy = bajar || picada ? -0.8 : Math.max(-0.6, Math.min(0.6, (e.altura - p.location.y) * 0.4 + 0.08));

  const f = p.getViewDirection();
  const n = Math.hypot(f.x, f.z) || 1;
  const fx = f.x / n, fz = f.z / n;
  const m = p.inputInfo.getMovementVector();
  p.applyKnockback({ x: (fx * m.y + fz * m.x) * 0.8, z: (fz * m.y - fx * m.x) * 0.8 }, vy);
  return true;
}

system.runInterval(() => {
  for (const p of world.getAllPlayers()) {
    const e = estadoDe(p);
    const salto = pulsa(p, InputButton.Jump);
    const nuevoSalto = salto && !e.salto;
    const estaba = e.enSuelo ?? false;
    e.salto = salto;
    e.enSuelo = p.isOnGround;
    if (e.seguro > 0 && p.isOnGround) e.seguro--;
    if (p.isOnGround && !e.gancho) e.usado = 0;

    if (!e.gancho && e.cuerda) quitarCuerda(e);
    if (e.gancho) { tirarGancho(p, e); e.seguro = 60; continue; }
    if (agarrar(p, e) || volar(p, e, nuevoSalto && !estaba)) { e.seguro = 60; continue; }

    if (estaba && salto && hayCercaOMuro(p)) {
      const { x, z } = p.getVelocity();
      p.applyKnockback({ x, z }, FUERZA);
    }
  }
}, 1);

// sin daño de caída mientras usas el equipo (y 3 s después)
world.beforeEvents.entityHurt.subscribe((ev) => {
  if (ev.damageSource.cause === "fall" && estados.get(ev.hurtEntity.id)?.seguro > 0) ev.cancel = true;
});

world.afterEvents.playerLeave.subscribe(({ playerId }) => {
  const e = estados.get(playerId);
  if (e) quitarCuerda(e);
  estados.delete(playerId);
});
