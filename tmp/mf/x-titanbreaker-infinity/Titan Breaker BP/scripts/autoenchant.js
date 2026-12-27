// Auto encantar: encanta al máximo el objeto que tienes en la mano.
import { EnchantmentTypes, EquipmentSlot } from "@minecraft/server";

// Orden de prioridad: si dos encantamientos son incompatibles
// (p. ej. Filo vs Aniquilacion, Remendar vs Infinidad), gana el primero.
const ENCHANT_IDS = [
  // Armadura
  "protection", "unbreaking", "mending", "thorns", "respiration", "aqua_affinity",
  "feather_falling", "depth_strider", "soul_speed", "swift_sneak",
  // Armas
  "sharpness", "looting", "fire_aspect", "knockback", "sweeping_edge",
  "smite", "bane_of_arthropods",
  // Herramientas
  "efficiency", "fortune", "silk_touch",
  // Arcos, ballestas, tridentes
  "power", "punch", "flame", "infinity",
  "quick_charge", "multishot", "piercing",
  "impaling", "riptide", "loyalty", "channeling",
  // Caña de pescar
  "luck_of_the_sea", "lure",
  // Mazo (mace)
  "density", "breach", "wind_burst",
  // Lanza (si existe en tu version)
  "lunge",
  // Protecciones especificas (solo si no hay "protection")
  "fire_protection", "blast_protection", "projectile_protection",
];
// No se aplican las maldiciones (binding_curse, vanishing).

function maxEnchant(itemStack) {
  const comp = itemStack.getComponent("minecraft:enchantable");
  if (!comp) return false;

  let changed = false;
  for (const id of ENCHANT_IDS) {
    let type;
    try {
      type = EnchantmentTypes.get(id);
    } catch {
      continue;
    }
    if (!type) continue;

    try {
      const current = comp.getEnchantment(type);
      if (current && current.level >= type.maxLevel) continue;

      const wanted = { type, level: type.maxLevel };
      if (current) {
        comp.removeEnchantment(type);
      }
      if (comp.canAddEnchantment(wanted)) {
        comp.addEnchantment(wanted);
        changed = true;
      } else if (current) {
        // No se pudo subir: restaurar el nivel original.
        comp.addEnchantment(current);
      }
    } catch {
      // Encantamiento no soportado por este item/version.
    }
  }
  return changed;
}

// Solo encanta el item que el jugador tiene en la mano (slot seleccionado).
export function autoEnchant(player) {
  const equip = player.getComponent("minecraft:equippable");
  if (!equip) return;

  const item = equip.getEquipment(EquipmentSlot.Mainhand);
  if (item && maxEnchant(item)) equip.setEquipment(EquipmentSlot.Mainhand, item);
}
