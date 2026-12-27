
import { world, system, ItemStack, EquipmentSlot, LocationWaypoint } from "@minecraft/server";

const GUIAS = ["np:casa", "np:tumba"];
const ARMADURA = [EquipmentSlot.Head, EquipmentSlot.Chest, EquipmentSlot.Legs, EquipmentSlot.Feet, EquipmentSlot.Offhand];
const leer = (p, k, d) => { const v = p.getDynamicProperty(k); return v ? JSON.parse(v) : d; };
const guardar = (p, k, v) => p.setDynamicProperty(k, JSON.stringify(v));
const bloque = (dim, pos) => { try { return dim.getBlock(pos); } catch { return undefined; } };

system.run(() => { world.gameRules.keepInventory = true; });

// ---------- Luz que te sigue ----------
system.runInterval(() => {
  for (const p of world.getAllPlayers()) {
    const h = p.getHeadLocation();
    const pos = { x: Math.floor(h.x), y: Math.floor(h.y), z: Math.floor(h.z) };
    const ant = leer(p, "np:luz");
    if (ant && ant.d === p.dimension.id && ant.x === pos.x && ant.y === pos.y && ant.z === pos.z) continue;
    if (ant) {
      const b = bloque(world.getDimension(ant.d), ant);
      if (b?.typeId === "minecraft:light_block_15") b.setType("minecraft:air");
    }
    const n = bloque(p.dimension, pos);
    if (n?.isAir) {
      n.setType("minecraft:light_block_15");
      guardar(p, "np:luz", { ...pos, d: p.dimension.id });
    } else p.setDynamicProperty("np:luz", undefined);
  }
}, 4);

// ---------- Guías con camino ----------
const libre = b => b && (b.isAir || b.typeId.includes("light_block") || /short_grass|tall_grass|fern|flower|snow_layer|torch|_carpet/.test(b.typeId));

// ---------- Icono en la barra localizadora ----------
const marcas = new Map(), avisados = new Set();
function marcar(p, tipo, meta) {
  const clave = p.id + tipo;
  let w = marcas.get(clave);
  try {
    if (!meta) {
      if (w && p.locatorBar.hasWaypoint(w)) p.locatorBar.removeWaypoint(w);
      marcas.delete(clave);
      return;
    }
    const lugar = { dimension: world.getDimension(meta.d), x: meta.x, y: meta.y, z: meta.z };
    if (!w) {
      const texture = { path: "ui/np/" + tipo, iconWidth: 1, iconHeight: 1 };
      w = new LocationWaypoint(lugar, { textureBoundsList: [{ lowerBound: 0, texture }] }, { red: 1, green: 1, blue: 1 });
      marcas.set(clave, w);
    } else w.setDimensionLocation(lugar);
    if (!p.locatorBar.hasWaypoint(w)) p.locatorBar.addWaypoint(w);
  } catch (e) {
    if (!avisados.has(clave)) { avisados.add(clave); p.sendMessage("§cError en la barra: " + e); }
  }
}

function camino(p, meta, particula, nombre) {
  if (meta.d !== p.dimension.id) {
    p.onScreenDisplay.setActionBar(nombre + " está en otra dimensión: " + meta.d.replace("minecraft:", ""));
    return;
  }
  const o = p.location, dx = meta.x - o.x, dz = meta.z - o.z, dist = Math.hypot(dx, dz);

  p.onScreenDisplay.setActionBar(`${nombre}: ${Math.round(dist)} bloques`);

  // partículas: una sola tanda por segundo, para que no se encimen
  if (system.currentTick % 20 >= 4) return;
  const punto = (x, y, z) => { try { p.spawnParticle(particula, { x, y, z }); } catch {} };
  let y = Math.floor(o.y);
  for (let k = Math.floor((dist - 1) / 1.5); k >= 0 && dist - k * 1.5 <= 32; k--) {
    const i = dist - k * 1.5; // puntos medidos desde el destino, quedan fijos
    const x = o.x + dx / dist * i, z = o.z + dz / dist * i;
    for (let n = 0; n < 40; n++) {
      const bl = bloque(p.dimension, { x, y, z });
      if (!bl || libre(bl)) break;
      y++;
    }
    for (let n = 0; n < 20 && libre(bloque(p.dimension, { x, y: y - 1, z })); n++) y--;
    punto(x, y + 0.3, z);
  }
  if (dist <= 32) for (let h = Math.min(y, meta.y) + 1; h <= Math.max(y, meta.y) + 3; h++) punto(meta.x, h + 0.3, meta.z);
}

// Limpia las antorchas que dejó la versión anterior
system.runInterval(() => {
  for (const p of world.getAllPlayers()) {
    const lista = leer(p, "np:antorchas", []);
    if (!lista.length) continue;
    guardar(p, "np:antorchas", lista.filter(t => {
      const b = bloque(world.getDimension(t.d), t);
      if (!b) return true;
      if (b.typeId === "minecraft:torch") b.setType("minecraft:air");
      return false;
    }));
  }
}, 40);
system.runInterval(() => {
  for (const p of world.getAllPlayers()) {
    const item = p.getComponent("equippable")?.getEquipment(EquipmentSlot.Mainhand);
    const casa = item?.typeId === "np:casa" ? p.getSpawnPoint() : undefined;
    marcar(p, "casa", casa && { x: casa.x + 0.5, y: casa.y, z: casa.z + 0.5, d: casa.dimension.id });
    marcar(p, "tumba", item?.typeId === "np:tumba" ? leer(p, "np:tumbas", []).at(-1) : undefined);
    if (item?.typeId === "np:casa") {
      const s = p.getSpawnPoint();
      if (s) camino(p, { x: s.x + 0.5, y: s.y, z: s.z + 0.5, d: s.dimension.id }, "np:punto_casa", "Casa");
      else { p.onScreenDisplay.setActionBar("Primero usa una cama para marcar tu casa"); }
    } else if (item?.typeId === "np:tumba") {
      const t = leer(p, "np:tumbas", []).at(-1);
      if (t) camino(p, t, "np:punto_tumba", "Tu cuerpo");
      else { p.onScreenDisplay.setActionBar("No tienes cosas por recuperar"); }
    }
  }
}, 4);

// ---------- Entregar las brújulas ----------
world.afterEvents.playerSpawn.subscribe(({ player }) => {
  const c = player.getComponent("inventory").container;
  const tiene = new Set();
  for (let i = 0; i < c.size; i++) tiene.add(c.getItem(i)?.typeId);
  tiene.add(player.getComponent("equippable").getEquipment(EquipmentSlot.Offhand)?.typeId);
  for (const id of GUIAS) if (!tiene.has(id)) c.addItem(new ItemStack(id));
});

// ---------- Cuerpo al morir ----------
world.afterEvents.entityDie.subscribe(({ deadEntity: p }) => {
  if (p.typeId !== "minecraft:player") return;
  const inv = p.getComponent("inventory").container, eq = p.getComponent("equippable");
  const ocupados = [];
  for (let i = 0; i < inv.size; i++) { const it = inv.getItem(i); if (it && !GUIAS.includes(it.typeId)) ocupados.push(i); }
  const puestos = ARMADURA.filter(s => { const it = eq.getEquipment(s); return it && !GUIAS.includes(it.typeId); });
  if (!ocupados.length && !puestos.length) return;

  const dim = p.dimension, l = p.location;
  const pos = { x: Math.floor(l.x) + 0.5, y: Math.floor(l.y), z: Math.floor(l.z) + 0.5 };
  if (pos.y < dim.heightRange.min + 5) pos.y = 70; // caída al vacío
  else for (let n = 0; n < 40 && bloque(dim, { ...pos, y: pos.y - 1 })?.isAir; n++) pos.y--;

  const cuerpo = dim.spawnEntity("np:cuerpo", pos); // si falla, conservas tus cosas
  const caja = cuerpo.getComponent("inventory").container;
  let n = 0;
  for (const i of ocupados) inv.moveItem(i, n++, caja);
  for (const s of puestos) { caja.setItem(n++, eq.getEquipment(s)); eq.setEquipment(s, undefined); }
  cuerpo.nameTag = "Cuerpo de " + p.name;
  cuerpo.setDynamicProperty("np:dueno", p.id);
  guardar(p, "np:tumbas", [...leer(p, "np:tumbas", []), { ...pos, d: dim.id, id: cuerpo.id }]);
}, { entityTypes: ["minecraft:player"] });

// ---------- Clic derecho: recuperar ----------
function recuperar(p, t) {
    if (!t.isValid) return;
    if (t.getDynamicProperty("np:dueno") !== p.id) return p.sendMessage("Ese no es tu cuerpo.");
    const caja = t.getComponent("inventory").container, eq = p.getComponent("equippable");
    const inv = p.getComponent("inventory").container;
    for (let i = 0; i < caja.size; i++) {
      const it = caja.getItem(i);
      if (!it) continue;
      const tipo = it.typeId;
      const ranura = tipo.endsWith("_helmet") ? EquipmentSlot.Head : tipo.endsWith("_chestplate") || tipo === "minecraft:elytra" ? EquipmentSlot.Chest
        : tipo.endsWith("_leggings") ? EquipmentSlot.Legs : tipo.endsWith("_boots") ? EquipmentSlot.Feet : tipo === "minecraft:shield" ? EquipmentSlot.Offhand : undefined;
      if (ranura && !eq.getEquipment(ranura)) eq.setEquipment(ranura, it);
      else { const resto = inv.addItem(it); if (resto) p.dimension.spawnItem(resto, p.location); }
      caja.setItem(i, undefined);
    }
    guardar(p, "np:tumbas", leer(p, "np:tumbas", []).filter(x => x.id !== t.id));
    t.remove();
    p.sendMessage("¡Recuperaste tus cosas!");
}
world.beforeEvents.playerInteractWithEntity.subscribe(ev => {
  const { player: p, target: t } = ev;
  if (t.typeId !== "np:cuerpo") return;
  ev.cancel = true;
  system.run(() => recuperar(p, t));
});
// En celular, un toque suele contar como golpe
world.afterEvents.entityHitEntity.subscribe(({ damagingEntity: p, hitEntity: t }) => {
  if (p.typeId === "minecraft:player" && t.typeId === "np:cuerpo") recuperar(p, t);
});
