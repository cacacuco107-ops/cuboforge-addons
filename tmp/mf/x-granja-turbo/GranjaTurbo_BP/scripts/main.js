import { world, system, ItemStack } from "@minecraft/server";
import { ActionFormData, ModalFormData } from "@minecraft/server-ui";

const RADIO = 8, ALTURA = 3;
const NOMBRES = {"minecraft:wheat": "Trigo", "minecraft:carrots": "Zanahorias", "minecraft:potatoes": "Papas", "minecraft:beetroot": "Remolacha", "minecraft:melon_stem": "Melón", "minecraft:pumpkin_stem": "Calabaza", "minecraft:sweet_berry_bush": "Bayas dulces", "minecraft:nether_wart": "Verruga del Nether", "minecraft:cocoa": "Cacao", "minecraft:cow": "Vacas", "minecraft:pig": "Cerdos", "minecraft:sheep": "Ovejas", "minecraft:chicken": "Pollos", "minecraft:mooshroom": "Champiñacas", "minecraft:goat": "Cabras", "minecraft:hoglin": "Hoglins", "minecraft:rabbit": "Conejos"};
let cfg = { cultivos: true, animales: true, segCultivos: 2, segAnimales: 5, apagados: [] };
const CULTIVOS = {
  "minecraft:wheat": ["growth", 7],
  "minecraft:carrots": ["growth", 7],
  "minecraft:potatoes": ["growth", 7],
  "minecraft:beetroot": ["growth", 7],
  "minecraft:melon_stem": ["growth", 7],
  "minecraft:pumpkin_stem": ["growth", 7],
  "minecraft:sweet_berry_bush": ["growth", 3],
  "minecraft:nether_wart": ["age", 3],
  "minecraft:cocoa": ["age", 2],
};

const ANIMALES = {
  "minecraft:cow": "minecraft:ageable_grow_up",
  "minecraft:pig": "minecraft:ageable_grow_up",
  "minecraft:sheep": "minecraft:ageable_grow_up",
  "minecraft:chicken": "minecraft:ageable_grow_up",
  "minecraft:mooshroom": "minecraft:ageable_grow_up",
  "minecraft:goat": "minecraft:ageable_grow_up",
  "minecraft:hoglin": "minecraft:ageable_grow_up",
  "minecraft:rabbit": "grow_up",
};

function crecer(dimension, x, y, z) {
  try {
    const bloque = dimension.getBlock({ x, y, z });
    if (!bloque) return;
    const datos = CULTIVOS[bloque.typeId];
    if (!datos || cfg.apagados.includes(bloque.typeId)) return;
    const [estado, max] = datos;
    const etapa = bloque.permutation.getState(estado);
    if (etapa < max) {
      bloque.setPermutation(bloque.permutation.withState(estado, etapa + 1));
    }
  } catch {
    // zona sin cargar o fuera del mundo
  }
}


system.run(() => {
  try { Object.assign(cfg, JSON.parse(world.getDynamicProperty("granja:cfg") ?? "{}")); } catch {}
});
const guardar = () => world.setDynamicProperty("granja:cfg", JSON.stringify(cfg));
const estado = (v) => (v ? "§a● ACTIVADO" : "§c● DESACTIVADO");

async function menu(jugador) {
  const r = await new ActionFormData()
    .title("§g§t§r§6§l★ GRANJA TURBO ★")
    .body(`§7Panel de control\n\n§fCultivos: ${estado(cfg.cultivos)} §8(${cfg.segCultivos} s)\n§fCrías: ${estado(cfg.animales)} §8(${cfg.segAnimales} s)\n§fApagados uno por uno: §e${cfg.apagados.length}`)
    .button("§2§lCULTIVOS\n§r§8Elige cuáles crecen", "textures/granja/cultivos")
    .button("§1§lANIMALES\n§r§8Elige qué crías crecen", "textures/granja/animales")
    .button("§5§lVELOCIDAD\n§r§8Ajusta los tiempos", "textures/granja/velocidad")
    .button("§2§lACTIVAR TODO", "textures/granja/todo_on")
    .button("§4§lDESACTIVAR TODO", "textures/granja/todo_off")
    .show(jugador);
  if (r.canceled) return;
  if (r.selection === 0) return lista(jugador, "cultivos", CULTIVOS, "§2§l✿ CULTIVOS");
  if (r.selection === 1) return lista(jugador, "animales", ANIMALES, "§1§l♥ ANIMALES");
  if (r.selection === 2) return velocidad(jugador);
  cfg.cultivos = cfg.animales = r.selection === 3;
  if (r.selection === 3) cfg.apagados = [];
  guardar();
  return menu(jugador);
}

async function lista(jugador, grupo, tabla, titulo) {
  const ids = Object.keys(tabla);
  const f = new ModalFormData().title("§g§t§r" + titulo);
  f.toggle("§6§lINTERRUPTOR GENERAL", { defaultValue: cfg[grupo] });
  f.divider();
  for (const id of ids) f.toggle("§e" + NOMBRES[id], { defaultValue: !cfg.apagados.includes(id) });
  f.submitButton("§lGUARDAR");
  const r = await f.show(jugador);
  if (!r.canceled) {
    const [general, ...cada] = r.formValues.filter((v) => v !== undefined);
    cfg[grupo] = general;
    cfg.apagados = cfg.apagados.filter((id) => !ids.includes(id)).concat(ids.filter((_, i) => !cada[i]));
    guardar();
  }
  return menu(jugador);
}

async function velocidad(jugador) {
  const r = await new ModalFormData()
    .title("§g§t§r§5§l⚡ VELOCIDAD")
    .slider("§aCultivos: segundos por etapa", 1, 10, { defaultValue: cfg.segCultivos, valueStep: 1 })
    .slider("§bCrías: segundos para crecer", 1, 30, { defaultValue: cfg.segAnimales, valueStep: 1 })
    .submitButton("§lGUARDAR")
    .show(jugador);
  if (!r.canceled) {
    [cfg.segCultivos, cfg.segAnimales] = r.formValues;
    guardar();
  }
  return menu(jugador);
}

world.afterEvents.itemUse.subscribe(({ source, itemStack }) => {
  if (itemStack.typeId === "granja:menu") menu(source);
});

let segundos = 0;
system.runInterval(() => {
  segundos++;
  const tocaC = cfg.cultivos && segundos % cfg.segCultivos === 0;
  const tocaA = cfg.animales && segundos % cfg.segAnimales === 0;
  for (const jugador of world.getAllPlayers()) {
    if (tocaC) {
      const p = jugador.location;
      const cx = Math.floor(p.x), cy = Math.floor(p.y), cz = Math.floor(p.z);
      for (let x = -RADIO; x <= RADIO; x++)
        for (let y = -ALTURA; y <= ALTURA; y++)
          for (let z = -RADIO; z <= RADIO; z++) crecer(jugador.dimension, cx + x, cy + y, cz + z);
    }
    if (tocaA) {
      for (const animal of jugador.dimension.getEntities({ location: jugador.location, maxDistance: 32 })) {
        try {
          const evento = ANIMALES[animal.typeId];
          if (evento && !cfg.apagados.includes(animal.typeId) && animal.hasComponent("minecraft:is_baby")) animal.triggerEvent(evento);
        } catch {}
      }
    }
  }
}, 20);

// Entrega el control a quien no lo tenga
system.runInterval(() => {
  for (const jugador of world.getAllPlayers()) {
    try {
      const inv = jugador.getComponent("minecraft:inventory").container;
      const enCursor = jugador.getComponent("minecraft:cursor_inventory")?.item?.typeId === "granja:menu";
      let tiene = enCursor;
      for (let i = 0; i < inv.size && !tiene; i++) tiene = inv.getItem(i)?.typeId === "granja:menu";
      if (!tiene && inv.emptySlotsCount > 0) {
        const control = new ItemStack("granja:menu", 1);
        control.keepOnDeath = true;
        inv.addItem(control);
      }
    } catch {
      // el jugador aún no está listo
    }
  }
}, 20);
