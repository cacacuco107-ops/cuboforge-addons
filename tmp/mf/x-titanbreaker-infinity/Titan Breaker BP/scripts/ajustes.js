// TITAN BREAKER ∞ - objeto "Ajustes": abre el menú y no se puede perder
// - No se puede tirar, guardar en cofres ni sacar del inventario (bloqueo de inventario)
// - Se queda contigo al morir
// - Si desaparece (/clear, modo creativo, etc.) se vuelve a entregar solo

import { mostrar } from "./hud.js";
import { world, system, ItemStack, ItemLockMode } from "@minecraft/server";

const ID = "titan:ajustes";
const SLOT_PREFERIDO = 8; // último espacio de la barra rápida
const faltan = new Map(); // revisiones seguidas sin el objeto
const avisoAt = new Map();

function crear() {
  const it = new ItemStack(ID, 1);
  it.setLore(["§7Toca para abrir el menú de Titan Breaker", "§8No se puede perder ni tirar"]);
  it.lockMode = ItemLockMode.inventory;
  it.keepOnDeath = true;
  return it;
}

export function asegurarAjustes(p) {
  if (!p.isValid) return;
  const inv = p.getComponent("minecraft:inventory")?.container;
  if (!inv) return;

  let found = false;
  for (let i = 0; i < inv.size; i++) {
    const it = inv.getItem(i);
    if (it?.typeId !== ID) continue;
    if (found) {
      inv.setItem(i, undefined); // sobran copias
      continue;
    }
    found = true;
    if (it.lockMode !== ItemLockMode.inventory || !it.keepOnDeath) {
      it.lockMode = ItemLockMode.inventory;
      it.keepOnDeath = true;
      inv.setItem(i, it);
    }
  }
  if (found) {
    faltan.delete(p.id);
    return;
  }

  // Dos revisiones seguidas sin el objeto (por si lo traes en el cursor del inventario)
  const n = (faltan.get(p.id) ?? 0) + 1;
  faltan.set(p.id, n);
  if (n < 2) return;

  const item = crear();
  if (!inv.getItem(SLOT_PREFERIDO)) {
    inv.setItem(SLOT_PREFERIDO, item);
    faltan.delete(p.id);
    return;
  }
  if (inv.emptySlotsCount > 0) {
    inv.addItem(item);
    faltan.delete(p.id);
    return;
  }
  // Inventario lleno: se avisa cada tanto
  if (system.currentTick - (avisoAt.get(p.id) ?? -1000) > 200) {
    avisoAt.set(p.id, system.currentTick);
    try {
      mostrar(p, "§eLibera un espacio para recibir tu objeto §bAjustes");
    } catch {}
  }
}

// abrir(player): función que abre el menú principal
export function iniciarAjustes(abrir) {
  world.afterEvents.itemUse.subscribe(({ source, itemStack }) => {
    if (itemStack?.typeId === ID) abrir(source);
  });
  world.beforeEvents.playerInteractWithBlock.subscribe((ev) => {
    if (ev.itemStack?.typeId !== ID) return;
    ev.cancel = true;
    if (ev.isFirstEvent) abrir(ev.player);
  });

  world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    faltan.delete(playerId);
    avisoAt.delete(playerId);
  });

  world.afterEvents.worldLoad.subscribe(() => {
    system.runInterval(() => {
      for (const p of world.getAllPlayers()) {
        try {
          asegurarAjustes(p);
        } catch {}
      }
    }, 20);
  });
}
