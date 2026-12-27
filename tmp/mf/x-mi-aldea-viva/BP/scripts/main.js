import { world, system, ItemStack, StructureSaveMode } from "@minecraft/server";
import { ActionFormData, ModalFormData } from "@minecraft/server-ui";

const ALDEANO = "minecraft:villager_v2";
const ITEM = "mav:aldeano_guardado";
const QUIETO = "mav:quieto";   // posición fija (Vector3)
const SIGUE = "mav:sigue";     // id del jugador
const espera = new Map();
const PROFESIONES = [["Armero", "minecraft:become_armorer", "textures/items/iron_chestplate", "armorer", "Armaduras y escudos"], ["Carnicero", "minecraft:become_butcher", "textures/items/beef_cooked", "butcher", "Carne y guisos"], ["Cartógrafo", "minecraft:become_cartographer", "textures/items/map_filled", "cartographer", "Mapas y estandartes"], ["Clérigo", "minecraft:become_cleric", "textures/items/brewing_stand", "cleric", "Perlas y experiencia"], ["Granjero", "minecraft:become_farmer", "textures/items/wheat", "farmer", "Comida y cultivos"], ["Pescador", "minecraft:become_fisherman", "textures/items/fish_raw", "fisherman", "Pescado y cañas"], ["Flechero", "minecraft:become_fletcher", "textures/items/bow_standby", "fletcher", "Arcos y flechas"], ["Peletero", "minecraft:become_leatherworker", "textures/items/leather", "leatherworker", "Cuero y monturas"], ["Bibliotecario", "minecraft:become_librarian", "textures/items/book_normal", "librarian", "Libros encantados"], ["Albañil", "minecraft:become_mason", "textures/blocks/brick", "mason", "Piedra y ladrillos"], ["Pastor", "minecraft:become_sheperd", "textures/items/shears", "shepherd", "Lana y tintes"], ["Herrero de herramientas", "minecraft:become_toolsmith", "textures/items/iron_pickaxe", "toolsmith", "Picos, hachas y palas"], ["Herrero de armas", "minecraft:become_weaponsmith", "textures/items/iron_sword", "weaponsmith", "Espadas y hachas"]];
const LIBROS = [["Reparación", "mav:libro_mending", null, null, "Nivel 1 · 5 esmeraldas"], ["Irrompibilidad", "mav:libro_unbreaking", null, null, "Nivel 3 · 7 esmeraldas"], ["Eficiencia", "mav:libro_efficiency", null, null, "Nivel 5 · 9 esmeraldas"], ["Fortuna", "mav:libro_fortune", null, null, "Nivel 3 · 7 esmeraldas"], ["Toque de seda", "mav:libro_silk_touch", null, null, "Nivel 1 · 5 esmeraldas"], ["Filo", "mav:libro_sharpness", null, null, "Nivel 5 · 9 esmeraldas"], ["Castigo", "mav:libro_smite", null, null, "Nivel 5 · 9 esmeraldas"], ["Botín", "mav:libro_looting", null, null, "Nivel 3 · 7 esmeraldas"], ["Aspecto ígneo", "mav:libro_fire_aspect", null, null, "Nivel 2 · 6 esmeraldas"], ["Protección", "mav:libro_protection", null, null, "Nivel 4 · 8 esmeraldas"], ["Caída de pluma", "mav:libro_feather_falling", null, null, "Nivel 4 · 8 esmeraldas"], ["Respiración", "mav:libro_respiration", null, null, "Nivel 3 · 7 esmeraldas"], ["Afinidad acuática", "mav:libro_aqua_affinity", null, null, "Nivel 1 · 5 esmeraldas"], ["Agilidad acuática", "mav:libro_depth_strider", null, null, "Nivel 3 · 7 esmeraldas"], ["Paso helado", "mav:libro_frost_walker", null, null, "Nivel 2 · 6 esmeraldas"], ["Espinas", "mav:libro_thorns", null, null, "Nivel 3 · 7 esmeraldas"], ["Poder", "mav:libro_power", null, null, "Nivel 5 · 9 esmeraldas"], ["Retroceso", "mav:libro_punch", null, null, "Nivel 2 · 6 esmeraldas"], ["Fuego", "mav:libro_flame", null, null, "Nivel 1 · 5 esmeraldas"], ["Infinidad", "mav:libro_infinity", null, null, "Nivel 1 · 5 esmeraldas"], ["Suerte marina", "mav:libro_luck_of_the_sea", null, null, "Nivel 3 · 7 esmeraldas"], ["Atracción", "mav:libro_lure", null, null, "Nivel 3 · 7 esmeraldas"], ["Lealtad", "mav:libro_loyalty", null, null, "Nivel 3 · 7 esmeraldas"], ["Conductividad", "mav:libro_channeling", null, null, "Nivel 1 · 5 esmeraldas"], ["Propulsión acuática", "mav:libro_riptide", null, null, "Nivel 3 · 7 esmeraldas"], ["Empalamiento", "mav:libro_impaling", null, null, "Nivel 5 · 9 esmeraldas"], ["Multidisparo", "mav:libro_multishot", null, null, "Nivel 1 · 5 esmeraldas"], ["Perforación", "mav:libro_piercing", null, null, "Nivel 4 · 8 esmeraldas"], ["Carga rápida", "mav:libro_quick_charge", null, null, "Nivel 3 · 7 esmeraldas"]];

const bloque = (p) => ({ x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) });

function libre(id) {
  const t = Date.now();
  if (t - (espera.get(id) ?? 0) < 700) return false;
  espera.set(id, t);
  return true;
}

function renombrar(jugador, a) {
  new ModalFormData().title("Renombrar")
    .textField("Nombre (vacío = quitar)", "Nombre", { defaultValue: a.nameTag })
    .show(jugador).then((r) => {
      if (!r.canceled && a.isValid) a.nameTag = String(r.formValues[0]).slice(0, 32);
    });
}

function guardar(jugador, a) {
  const inv = jugador.getComponent("minecraft:inventory").container;
  if (inv.emptySlotsCount === 0) return jugador.sendMessage("§cNecesitas un hueco libre.");
  const b = bloque(a.location);
  // La estructura guarda todo lo que haya en el bloque: exigir que esté solo.
  const otros = a.dimension.getEntities({ location: a.location, maxDistance: 2 }).filter((e) => {
    const c = bloque(e.location);
    return e.id !== a.id && e.typeId !== "minecraft:player" && c.x === b.x && c.y === b.y && c.z === b.z;
  });
  if (otros.length) return jugador.sendMessage("§cHay otra entidad en el mismo bloque. Apártala.");

  const id = "mav:a" + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
  const nombre = a.nameTag || "Aldeano";
  a.setDynamicProperty(QUIETO, undefined);
  a.setDynamicProperty(SIGUE, undefined);
  world.structureManager.createFromWorld(id, a.dimension, b, b, {
    includeBlocks: false, includeEntities: true, saveMode: StructureSaveMode.World,
  });
  const item = new ItemStack(ITEM, 1);
  item.setDynamicProperty("mav:id", id);
  item.setLore(["§7" + nombre]);
  inv.addItem(item);
  a.remove();
  jugador.sendMessage(`§a${nombre} guardado. Usa el ítem sobre un bloque para soltarlo.`);
}

function elegir(jugador, a, titulo, lista) {
  if (a.hasComponent("minecraft:is_baby")) return jugador.sendMessage("§cLos bebés no comercian.");
  const f = new ActionFormData().title("§m§a§v§r§l" + titulo).body("Sus ofertas actuales se reemplazan.");
  for (const [nombre, , icono, , detalle] of lista) f.button("§l" + nombre + "§r\n§b" + detalle, icono ?? "textures/items/book_enchanted");
  f.button("§cVolver", "textures/ui/arrow_left");
  f.show(jugador).then((r) => {
    if (r.canceled || !a.isValid) return;
    if (r.selection === lista.length) return menu(jugador, a);
    a.triggerEvent("mav:limpiar");
    system.runTimeout(() => a.isValid && a.triggerEvent(lista[r.selection][1]), 10);
  });
}

function reponer(a) {
  a.triggerEvent("mav:fin_reponer");
  system.runTimeout(() => a.isValid && a.triggerEvent("minecraft:resupply_trades"), 2);
}

function menu(jugador, a) {
  const quieto = a.getDynamicProperty(QUIETO) !== undefined;
  const sigue = a.getDynamicProperty(SIGUE) === jugador.id;
  const familia = a.getComponent("minecraft:type_family");
  const biblio = familia.hasTypeFamily("librarian");
  const bebe = a.hasComponent("minecraft:is_baby");
  const oficio = PROFESIONES.find((p) => familia.hasTypeFamily(p[3]))?.[0] ?? (bebe ? "Bebé" : "Sin oficio");
  const vida = a.getComponent("minecraft:health");
  const actual = Math.max(0, Math.ceil(vida.currentValue));
  const llenos = Math.round((10 * actual) / vida.effectiveMax);
  const barra = "§a" + "|".repeat(llenos * 2) + "§7" + "|".repeat((10 - llenos) * 2);
  const estado = quieto ? "§eQuieto" : sigue ? "§bSiguiéndote" : "§aLibre";
  const boton = (texto, detalle) => `§l${texto}§r\n§b${detalle}`;
  const f = new ActionFormData().title("§m§a§v§r§lMi Aldea Viva")
    .body(`§6§l${a.nameTag || "Aldeano"}§r §7· §f${oficio}\n§7Vida ${barra} §f${actual}/${vida.effectiveMax}\n§7Estado: ${estado}`)
    .button(boton("Renombrar", "Ponle un nombre"), "textures/items/name_tag")
    .button(boton(quieto ? "Dejar que camine" : "Quedarse quieto", quieto ? "Vuelve a moverse" : "No se moverá"), "textures/items/iron_boots")
    .button(boton(sigue ? "Dejar de seguirme" : "Seguirme", sigue ? "Se queda por aquí" : "Irá contigo"), "textures/items/lead")
    .button(boton("Guardar en ítem", "Llévalo en el inventario"), "textures/items/egg")
    .button(boton("Cambiar profesión", "13 oficios"), "textures/items/emerald")
    .button(boton("Reponer ofertas", "Comercios llenos otra vez"), "textures/items/clock_item");
  if (biblio) f.button(boton("Elegir libro", "29 encantamientos"), "textures/items/book_enchanted");
  f.show(jugador).then((r) => {
      if (r.canceled || !a.isValid) return;
      if (r.selection === 0) renombrar(jugador, a);
      if (r.selection === 1) {
        a.setDynamicProperty(SIGUE, undefined);
        a.setDynamicProperty(QUIETO, quieto ? undefined : a.location);
      }
      if (r.selection === 2) {
        a.setDynamicProperty(QUIETO, undefined);
        a.setDynamicProperty(SIGUE, sigue ? undefined : jugador.id);
      }
      if (r.selection === 3) guardar(jugador, a);
      if (r.selection === 4) elegir(jugador, a, "Profesión", PROFESIONES);
      if (r.selection === 5) reponer(a);
      if (r.selection === 6) elegir(jugador, a, "Libro", LIBROS);
    });
}

world.beforeEvents.playerInteractWithEntity.subscribe((ev) => {
  const { player, target } = ev;
  if (target.typeId !== ALDEANO || !player.isSneaking) return;
  ev.cancel = true;
  if (libre(player.id)) system.run(() => target.isValid && menu(player, target));
});

world.beforeEvents.playerInteractWithBlock.subscribe((ev) => {
  const { player, block, blockFace, itemStack } = ev;
  if (itemStack?.typeId !== ITEM) return;
  ev.cancel = true;
  if (!ev.isFirstEvent || !libre(player.id)) return;
  const paso = { Up: [0, 1, 0], Down: [0, -2, 0], North: [0, 0, -1], South: [0, 0, 1], East: [1, 0, 0], West: [-1, 0, 0] }[blockFace];
  const destino = { x: block.x + paso[0], y: block.y + paso[1], z: block.z + paso[2] };
  const slot = player.selectedSlotIndex;
  system.run(() => {
    const inv = player.getComponent("minecraft:inventory").container;
    const id = inv.getItem(slot)?.getDynamicProperty("mav:id");
    if (!id || !world.structureManager.get(id)) return player.sendMessage("§cEste ítem está vacío.");
    const abajo = player.dimension.getBlock(destino);
    const arriba = abajo?.above();
    if (!abajo?.isAir || !arriba?.isAir) return player.sendMessage("§cHacen falta 2 bloques de aire.");
    world.structureManager.place(id, player.dimension, destino, { includeBlocks: false, includeEntities: true });
    world.structureManager.delete(id);
    inv.setItem(slot, undefined);
  });
});

system.runInterval(() => {
  for (const d of ["overworld", "nether", "the_end"]) {
    for (const a of world.getDimension(d).getEntities({ type: ALDEANO })) {
      const fijo = a.getDynamicProperty(QUIETO);
      if (fijo) { a.tryTeleport(fijo); continue; }
      const dueno = a.getDynamicProperty(SIGUE);
      if (!dueno) continue;
      const j = world.getAllPlayers().find((p) => p.id === dueno);
      if (!j || j.dimension.id !== a.dimension.id || !j.isOnGround) continue;
      const dx = j.location.x - a.location.x, dz = j.location.z - a.location.z;
      if (Math.hypot(dx, dz) > 6) a.tryTeleport(j.location);
    }
  }
}, 10);

const curando = new Set();
world.beforeEvents.playerInteractWithEntity.subscribe((ev) => {
  const { player, target, itemStack } = ev;
  if (target.typeId !== "minecraft:zombie_villager_v2" || itemStack?.typeId !== "minecraft:golden_apple") return;
  ev.cancel = true;
  if (curando.has(target.id)) return;
  const id = target.id;
  curando.add(id);
  system.run(() => {
    system.runTimeout(() => curando.delete(id), 100);
    if (!target.isValid) return;
    if (player.getGameMode() !== "Creative") player.runCommand("clear @s golden_apple 0 1");
    target.triggerEvent("mav:curar");
  });
});
