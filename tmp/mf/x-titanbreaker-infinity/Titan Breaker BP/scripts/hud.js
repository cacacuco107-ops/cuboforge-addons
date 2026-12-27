// TITAN BREAKER ∞ - HUD, barras de vida y coordenadas de muerte
import { world, system, MolangVariableMap, EquipmentSlot, CommandPermissionLevel, CustomCommandStatus } from "@minecraft/server";
import { ModalFormData, FormCancelationReason } from "@minecraft/server-ui";
import { esSlime } from "./chunks.js";

const KEY = "titan:hud";
const KEY_MUERTE = "titan:muerte";
const BASE = { barras: true, inv: false, mira: 1, coords: true, dia: true, dur: true, muerte: true };
const DIMS = { "minecraft:overworld": "Overworld", "minecraft:nether": "Nether", "minecraft:the_end": "End" };
const avisos = new Map(); // avisos de Titan: se muestran debajo del HUD, sin taparlo

export function mostrar(p, aviso) {
  avisos.set(p.id, { t: aviso, hasta: system.currentTick + 40 });
  pintar(p);
}

function pintar(p) {
  const a = avisos.get(p.id);
  const t = [texto(p, leer(p, KEY, BASE)), a && system.currentTick < a.hasta ? a.t : ""].filter(Boolean).join("§r\n");
  if (t) p.onScreenDisplay.setActionBar(t);
}

function leer(p, key, base) {
  try {
    const t = p.getDynamicProperty(key);
    return t ? { ...base, ...JSON.parse(t) } : base && { ...base };
  } catch {
    return base && { ...base };
  }
}

function durabilidad(item) {
  const d = item?.getComponent("minecraft:durability");
  if (!d) return undefined;
  const queda = d.maxDurability - d.damage;
  const pct = queda / d.maxDurability;
  return `${pct > 0.5 ? "§a" : pct > 0.2 ? "§e" : "§c"}${queda}`;
}

function texto(p, c) {
  const lineas = [];
  const l = p.location;
  const x = Math.floor(l.x), y = Math.floor(l.y), z = Math.floor(l.z);
  const top = [];
  if (c.coords) top.push(`§eXYZ §f${x} ${y} ${z}`);
  if (c.dia) {
    const hora = (world.getTimeOfDay() / 1000 + 6) % 24;
    const hh = String(Math.floor(hora)).padStart(2, "0");
    const mm = String(Math.floor((hora % 1) * 60)).padStart(2, "0");
    top.push(`§bDía §f${world.getDay()} §7${hh}:${mm}`);
  }
  if (top.length) lineas.push(top.join("  "));

  const info = leer(p, "titan:chunks", { on: false, info: true });
  if (info.on && info.info) {
    const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
    const slime = p.dimension.id === "minecraft:overworld" && esSlime(cx, cz);
    lineas.push(`§eChunk §f${cx}, ${cz} §7(X ${cx * 16} a ${cx * 16 + 15}, Z ${cz * 16} a ${cz * 16 + 15})${slime ? "  §a§lCHUNK DE SLIME§r" : ""}`);
  }

  if (c.dur) {
    const eq = p.getComponent("minecraft:equippable");
    const partes = [];
    for (const [nombre, slot] of [["Mano", EquipmentSlot.Mainhand], ["Casco", EquipmentSlot.Head], ["Pecho", EquipmentSlot.Chest], ["Piernas", EquipmentSlot.Legs], ["Botas", EquipmentSlot.Feet]]) {
      const d = durabilidad(eq?.getEquipment(slot));
      if (d) partes.push(`§7${nombre} ${d}`);
    }
    if (partes.length) lineas.push(partes.join(" "));
  }

  const m = c.muerte ? leer(p, KEY_MUERTE) : undefined;
  if (m) {
    const lejos = m.dim === p.dimension.id ? ` §7(a ${Math.round(Math.hypot(m.x - x, m.z - z))} bloques)` : "";
    lineas.push(`§cMuerte §f${m.x} ${m.y} ${m.z} §7${DIMS[m.dim] ?? m.dim}${lejos}`);
  }
  return lineas.join("§r\n");
}

// Las barras van en el modelo de cada mob; esto solo las oculta o muestra para este jugador
function mostrarBarras(p, ver) {
  for (const e of p.dimension.getEntities({ location: p.location, maxDistance: 48, excludeTypes: ["minecraft:item", "minecraft:xp_orb", "minecraft:player"] })) {
    try {
      e.playAnimation("animation.titan_vida.nada", { players: [p], stopExpression: `v.tb_ocultar = ${ver ? 0 : 1}; return 1;` });
    } catch {}
  }
}

world.afterEvents.entityDie.subscribe(({ deadEntity: p }) => {
  try {
    const l = p.location;
    const m = { x: Math.floor(l.x), y: Math.floor(l.y), z: Math.floor(l.z), dim: p.dimension.id };
    p.setDynamicProperty(KEY_MUERTE, JSON.stringify(m));
  } catch {}
}, { entityTypes: ["minecraft:player"] });

world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  const m = leer(player, KEY_MUERTE);
  if (!initialSpawn && m) player.sendMessage(`§cMoriste en §f${m.x} ${m.y} ${m.z} §7(${DIMS[m.dim] ?? m.dim})`);
});

world.afterEvents.playerLeave.subscribe(({ playerId }) => avisos.delete(playerId));

world.afterEvents.worldLoad.subscribe(() => {
  system.runInterval(() => {
    for (const p of world.getAllPlayers()) {
      try {
        pintar(p);
      } catch {}
    }
  }, 5);
  system.runInterval(() => {
    for (const p of world.getAllPlayers()) {
      try {
        if (!leer(p, KEY, BASE).barras) mostrarBarras(p, false);
      } catch {}
    }
  }, 30);
});

// La interfaz (ui/hud_screen.json) lee este título invisible para el inventario y la mira
function avisarInventario(p) {
  try {
    const c = leer(p, KEY, BASE);
    p.onScreenDisplay.setTitle(`tbui:i${c.inv ? 1 : 0}:m${c.mira}`, { fadeInDuration: 0, stayDuration: 0, fadeOutDuration: 0 });
    // Esa duración en cero también ocultaba el texto del HUD: se restaura la normal
    system.runTimeout(() => {
      try {
        p.runCommand("title @s times 10 70 20");
      } catch {}
    }, 4);
  } catch {}
}

world.afterEvents.playerSpawn.subscribe(({ player }) => {
  // Con espera, para no pisar el título de bienvenida
  system.runTimeout(() => avisarInventario(player), 140);
});

export async function abrirHud(p, intentos = 0) {
  if (!p.isValid) return;
  const c = leer(p, KEY, BASE);
  const f = new ModalFormData().title("§l§eHUD y barras").submitButton("Aplicar");
  f.toggle("Barras de vida en los mobs", { defaultValue: c.barras });
  f.dropdown("Mira", ["Ninguna", "Cruz", "Punto", "Círculo", "Cruz abierta"], { defaultValueIndex: c.mira });
  f.toggle("Inventario en pantalla", { defaultValue: c.inv });
  f.toggle("Coordenadas", { defaultValue: c.coords });
  f.toggle("Día y hora", { defaultValue: c.dia });
  f.toggle("Durabilidad", { defaultValue: c.dur });
  f.toggle("Lugar de tu última muerte", { defaultValue: c.muerte });
  const r = await f.show(p);
  if (r.canceled) {
    if (r.cancelationReason === FormCancelationReason.UserBusy && intentos < 20)
      system.runTimeout(() => abrirHud(p, intentos + 1), 10);
    return;
  }
  const [barrasOn, mira, inv, coords, dia, dur, muerte] = r.formValues;
  p.setDynamicProperty(KEY, JSON.stringify({ barras: barrasOn, mira, inv, coords, dia, dur, muerte }));
  avisarInventario(p);
  if (barrasOn) mostrarBarras(p, true);
}

system.beforeEvents.startup.subscribe(({ customCommandRegistry }) => {
  customCommandRegistry.registerCommand(
    { name: "titan:barras", description: "Configura el HUD y las barras de vida", permissionLevel: CommandPermissionLevel.Any, cheatsRequired: false },
    (origin) => {
      const p = origin.sourceEntity;
      if (p?.typeId === "minecraft:player") system.run(() => abrirHud(p));
      return { status: CustomCommandStatus.Success };
    }
  );
});
