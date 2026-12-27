// TITAN BREAKER ∞ - basurero: elige qué objetos de tu inventario quieres eliminar

import { mostrar as avisar } from "./hud.js";
import { system } from "@minecraft/server";
import { ActionFormData, ModalFormData, FormCancelationReason } from "@minecraft/server-ui";

const esperar = (ticks) => new Promise((res) => system.runTimeout(res, ticks));

async function mostrar(p, form, intentos = 60) {
  for (let i = 0; i < intentos; i++) {
    if (!p.isValid) return undefined;
    const r = await form.show(p);
    if (r.canceled && r.cancelationReason === FormCancelationReason.UserBusy) {
      await esperar(10);
      continue;
    }
    return r;
  }
  return undefined;
}

const say = (p, t) => {
  try {
    avisar(p, t);
  } catch {}
};

// ---------- Datos del objeto ----------

function enchanted(it) {
  try {
    return (it.getComponent("minecraft:enchantable")?.getEnchantments().length ?? 0) > 0;
  } catch {
    return false;
  }
}

function hasDurability(it) {
  try {
    return !!it.getComponent("minecraft:durability");
  } catch {
    return false;
  }
}

// Lo que NO se junta con otras pilas: encantado, con nombre, con descripción, herramientas/armaduras,
// y los contenedores que pueden llevar cosas dentro (shulkers, bolsas).
function special(it) {
  try {
    if (enchanted(it) || hasDurability(it)) return true;
    if (it.nameTag) return true;
    if (it.getLore().length > 0) return true;
    const id = it.typeId;
    return id.includes("shulker_box") || id.includes("bundle");
  } catch {
    return true;
  }
}

// Nombre en el idioma del jugador (si el juego está en español, sale en español)
function nombre(it) {
  if (it.nameTag) return { text: it.nameTag };
  try {
    if (it.localizationKey) return { translate: it.localizationKey };
  } catch {}
  return { text: it.typeId.replace("minecraft:", "").replace(/_/g, " ") };
}

// ---------- Lista de lo que se puede eliminar ----------

function entradas(inv) {
  const lista = [];
  const grupos = new Map();
  for (let i = 0; i < inv.size; i++) {
    const it = inv.getItem(i);
    if (!it || it.typeId.startsWith("titan:")) continue; // el Control de Titan Breaker no se toca
    const barra = i < 9;
    if (special(it)) {
      lista.push({ slots: [i], it, total: it.amount, barra, especial: true });
      continue;
    }
    const k = (barra ? "b:" : "i:") + it.typeId;
    let g = grupos.get(k);
    if (!g) {
      g = { slots: [], it, total: 0, barra, especial: false };
      grupos.set(k, g);
      lista.push(g);
    }
    g.slots.push(i);
    g.total += it.amount;
  }
  // Primero el inventario y al final la barra rápida
  return lista.sort((a, b) => Number(a.barra) - Number(b.barra) || a.slots[0] - b.slots[0]);
}

function etiqueta(e, conMarcas = true) {
  const raw = [];
  if (conMarcas && e.barra) raw.push({ text: "§7[Barra] §r" });
  if (conMarcas && e.especial && (enchanted(e.it) || e.it.nameTag)) raw.push({ text: "§d✦ §r" });
  raw.push(nombre(e.it));
  raw.push({ text: ` §7x${e.total}` });
  return { rawtext: raw };
}

// ---------- Menú ----------

export async function abrirBasurero(p, volver) {
  if (!p.isValid) return;
  const inv = p.getComponent("minecraft:inventory")?.container;
  if (!inv) return;

  const lista = entradas(inv);
  if (!lista.length) {
    say(p, "§eNo tienes nada que eliminar");
    return volver?.();
  }

  const f = new ModalFormData().title("§l§cBasurero").submitButton("Continuar");
  f.toggle("§e§lMarcar todo§r §7(menos la barra rápida)", { defaultValue: false });
  for (const e of lista) f.toggle(etiqueta(e), { defaultValue: false });

  const r = await mostrar(p, f);
  if (!r || r.canceled) return volver?.();

  const vals = r.formValues ?? [];
  const todo = vals[0] === true;
  const elegidas = lista.filter((e, i) => vals[i + 1] === true || (todo && !e.barra));
  if (!elegidas.length) {
    say(p, "§eNo marcaste nada");
    return abrirBasurero(p, volver);
  }
  return confirmar(p, elegidas, volver);
}

async function confirmar(p, elegidas, volver) {
  const total = elegidas.reduce((n, e) => n + e.total, 0);
  const raw = [{ text: `Vas a eliminar §c§l${total}§r objeto(s) para siempre:\n\n` }];
  const MAX = 14;
  elegidas.slice(0, MAX).forEach((e) => {
    raw.push({ text: "§7- §r" }, ...etiqueta(e, false).rawtext, { text: "\n" });
  });
  if (elegidas.length > MAX) raw.push({ text: `§7... y ${elegidas.length - MAX} más\n` });
  if (elegidas.some((e) => e.especial && (enchanted(e.it) || e.it.nameTag)))
    raw.push({ text: "\n§d✦ Incluye objetos encantados o con nombre." });

  const f = new ActionFormData()
    .title("§l§c¿Eliminar?")
    .body({ rawtext: raw })
    .button("§c§lSí, eliminar")
    .button("Cancelar");
  const r = await mostrar(p, f);
  if (!r || r.canceled || r.selection !== 0) {
    say(p, "§7Cancelado, no se eliminó nada");
    return abrirBasurero(p, volver);
  }

  // Se vuelve a revisar el inventario por si cambió mientras elegías
  const inv = p.getComponent("minecraft:inventory")?.container;
  if (!inv) return;
  let borrados = 0;
  for (const e of elegidas) {
    for (const s of e.slots) {
      try {
        const it = inv.getItem(s);
        if (!it || it.typeId !== e.it.typeId) continue;
        borrados += it.amount;
        inv.setItem(s, undefined);
      } catch {}
    }
  }
  try {
    p.playSound("random.fizz", { pitch: 1.2 });
  } catch {}
  say(p, borrados ? `§c§lBasurero§r §f${borrados} objeto(s) eliminados` : "§eNo se eliminó nada");
}
