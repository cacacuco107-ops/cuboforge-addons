// TITAN BREAKER ∞ - X-Ray: contornos de colores visibles a través de las paredes
import { world, system, BlockVolume, CommandPermissionLevel, CustomCommandStatus } from "@minecraft/server";
import { ModalFormData, FormCancelationReason } from "@minecraft/server-ui";

const ENTIDAD = "titan:xray_box";
const KEY = "titan:xray";
const RADIOS = { min: 6, max: 20 };
const MAX_CAJAS = 150; // por jugador, para no causar lag

// El orden coincide con las texturas del paquete de recursos
const TIPOS = [
  {"id": "diamante", "nombre": "§bDiamante", "bloques": ["minecraft:diamond_ore", "minecraft:deepslate_diamond_ore"]},
  {"id": "debris", "nombre": "§5Escombros ancestrales", "bloques": ["minecraft:ancient_debris"]},
  {"id": "esmeralda", "nombre": "§aEsmeralda", "bloques": ["minecraft:emerald_ore", "minecraft:deepslate_emerald_ore"]},
  {"id": "oro", "nombre": "§eOro", "bloques": ["minecraft:gold_ore", "minecraft:deepslate_gold_ore", "minecraft:nether_gold_ore"]},
  {"id": "hierro", "nombre": "§fHierro", "bloques": ["minecraft:iron_ore", "minecraft:deepslate_iron_ore"]},
  {"id": "redstone", "nombre": "§cRedstone", "bloques": ["minecraft:redstone_ore", "minecraft:lit_redstone_ore", "minecraft:deepslate_redstone_ore", "minecraft:lit_deepslate_redstone_ore"]},
  {"id": "lapis", "nombre": "§9Lapislázuli", "bloques": ["minecraft:lapis_ore", "minecraft:deepslate_lapis_ore"]},
  {"id": "cobre", "nombre": "§6Cobre", "bloques": ["minecraft:copper_ore", "minecraft:deepslate_copper_ore"]},
  {"id": "carbon", "nombre": "§8Carbón", "bloques": ["minecraft:coal_ore", "minecraft:deepslate_coal_ore"]},
  {"id": "cuarzo", "nombre": "§fCuarzo", "bloques": ["minecraft:quartz_ore"]},
  {"id": "spawner", "nombre": "§dSpawners", "bloques": ["minecraft:mob_spawner", "minecraft:trial_spawner"]},
  {"id": "cofre", "nombre": "§6Cofres y barriles", "bloques": ["minecraft:chest", "minecraft:trapped_chest", "minecraft:barrel", "minecraft:ender_chest"]}
];
const TIPO_DE = new Map(TIPOS.flatMap((t, i) => t.bloques.map((b) => [b, i])));
const cajas = new Map(); // posición -> entidad
const vistas = new Map(); // jugador -> Map(posición -> datos)

function leer(p) {
  const base = { on: false, radio: 12, tipos: ["diamante", "debris"], hostiles: true, pacificos: false, jugadores: false };
  try {
    return { ...base, ...JSON.parse(p.getDynamicProperty(KEY) ?? "{}") };
  } catch {
    return base;
  }
}

export async function abrirXray(p, intentos = 0) {
  if (!p.isValid) return;
  const c = leer(p);
  const f = new ModalFormData().title("§l§dX-Ray").toggle("§lActivar X-Ray", { defaultValue: c.on });
  f.slider("Radio (bloques)", RADIOS.min, RADIOS.max, { defaultValue: c.radio, valueStep: 1 });
  for (const t of TIPOS) f.toggle(t.nombre, { defaultValue: c.tipos.includes(t.id) });
  f.toggle("§cMobs hostiles", { defaultValue: c.hostiles });
  f.toggle("§aAnimales y otros mobs", { defaultValue: c.pacificos });
  f.toggle("§dOtros jugadores", { defaultValue: c.jugadores });
  const r = await f.show(p);
  if (r.canceled) {
    if (r.cancelationReason === FormCancelationReason.UserBusy && intentos < 20)
      system.runTimeout(() => abrirXray(p, intentos + 1), 10);
    return;
  }
  const [on, radio, ...marcas] = r.formValues;
  const [hostiles, pacificos, jugadores] = marcas.slice(TIPOS.length);
  p.setDynamicProperty(KEY, JSON.stringify({ on, radio, hostiles, pacificos, jugadores, tipos: TIPOS.filter((_, i) => marcas[i]).map((t) => t.id) }));
  p.sendMessage(on ? "§dX-Ray §aactivado" : "§dX-Ray §cdesactivado");
}

// Busca por capas para repartir el trabajo entre varios ticks
function* escanear() {
  const activos = new Set();
  for (const p of world.getAllPlayers()) {
    if (!p.isValid) continue;
    const c = leer(p);
    const incluir = TIPOS.filter((t) => c.tipos.includes(t.id)).flatMap((t) => t.bloques);
    if (!c.on || incluir.length === 0) continue;
    const dim = p.dimension;
    const o = p.location;
    const x = Math.floor(o.x), y = Math.floor(o.y), z = Math.floor(o.z);
    const R = c.radio;
    const rango = dim.heightRange;
    const desde = Math.max(rango.min, y - R);
    const hasta = Math.min(rango.max - 1, y + R);
    const hallados = [];
    for (let capa = desde; capa <= hasta; capa += 4) {
      try {
        const vol = new BlockVolume({ x: x - R, y: capa, z: z - R }, { x: x + R, y: Math.min(capa + 3, hasta), z: z + R });
        const lista = dim.getBlocks(vol, { includeTypes: incluir }, true);
        for (const l of lista.getBlockLocationIterator()) {
          const b = dim.getBlock(l);
          const tipo = b && TIPO_DE.get(b.typeId);
          if (tipo === undefined) continue;
          hallados.push({ dim, tipo, bloque: b.typeId, l: { x: l.x, y: l.y, z: l.z }, d: (l.x - x) ** 2 + (l.y - y) ** 2 + (l.z - z) ** 2 });
        }
      } catch {}
      yield;
      if (!p.isValid) break;
    }
    if (!p.isValid) continue;
    hallados.sort((a, b) => a.d - b.d);
    vistas.set(p.id, new Map(hallados.slice(0, MAX_CAJAS).map((h) => [`${h.dim.id}|${h.l.x},${h.l.y},${h.l.z}`, h])));
    activos.add(p.id);
  }
  for (const id of vistas.keys()) if (!activos.has(id)) vistas.delete(id);
  sincronizar();
}

// Crea las cajas nuevas y borra las que sobran (bloque picado, lejos o apagado)
function sincronizar() {
  const quiero = new Map();
  for (const m of vistas.values()) for (const [k, h] of m) quiero.set(k, h);
  for (const [k, e] of cajas) {
    if (quiero.has(k) && e.isValid) continue;
    if (e.isValid) e.remove();
    cajas.delete(k);
  }
  for (const [k, h] of quiero) {
    if (cajas.has(k)) continue;
    try {
      const pos = { x: h.l.x + 0.5, y: h.l.y, z: h.l.z + 0.5 };
      const nombre = h.bloque.replace("minecraft:", "");
      const esCofre = nombre === "chest" || nombre === "trapped_chest" || nombre === "ender_chest";
      const e = h.dim.spawnEntity(esCofre ? "titan:xray_mob_cofre_" + nombre : ENTIDAD, pos);
      if (esCofre) {
        const cara = h.dim.getBlock(h.l)?.permutation.getState("minecraft:cardinal_direction");
        e.teleport(pos, { rotation: { x: 0, y: { south: 0, west: 90, north: 180, east: -90 }[cara] ?? 0 } });
      } else e.setProperty("titan:tipo", h.tipo);
      cajas.set(k, e);
    } catch {}
  }
}

world.afterEvents.worldLoad.subscribe(() => {
  let ocupado = false;
  system.runInterval(() => {
    if (ocupado) return;
    ocupado = true;
    system.runJob((function* () {
      try {
        yield* escanear();
      } finally {
        ocupado = false;
      }
    })());
  }, 20);
});

system.beforeEvents.startup.subscribe(({ customCommandRegistry }) => {
  customCommandRegistry.registerCommand(
    { name: "titan:xray", description: "Abre el menú de X-Ray", permissionLevel: CommandPermissionLevel.Any, cheatsRequired: false },
    (origin) => {
      const p = origin.sourceEntity;
      if (p?.typeId === "minecraft:player") system.run(() => abrirXray(p));
      return { status: CustomCommandStatus.Success };
    }
  );
});

// ---------- Mobs: cajas que siguen a cada criatura ----------
const HOSTIL = TIPOS.length, PACIFICO = HOSTIL + 1, JUGADOR = HOSTIL + 2;
const MAX_MOBS = 40; // por jugador
const seguidos = new Map(); // id del mob -> { mob, caja }

// [ancho, alto] aproximados en bloques
const TALLAS = {
  zombie: [0.6, 1.9], husk: [0.6, 1.9], drowned: [0.6, 1.9], skeleton: [0.6, 1.9], stray: [0.6, 1.9], bogged: [0.6, 1.9],
  creeper: [0.6, 1.7], spider: [1.4, 0.9], cave_spider: [0.7, 0.5], enderman: [0.6, 2.9], witch: [0.6, 1.9],
  slime: [1.1, 1.1], magma_cube: [1.1, 1.1], silverfish: [0.5, 0.3], endermite: [0.4, 0.3], phantom: [0.9, 0.5],
  blaze: [0.6, 1.8], ghast: [4, 4], wither_skeleton: [0.7, 2.4], wither: [1, 3], warden: [0.9, 2.9], ravager: [1.95, 2.2],
  hoglin: [1.4, 1.4], zoglin: [1.4, 1.4], guardian: [0.85, 0.85], elder_guardian: [2, 2], shulker: [1, 1],
  cow: [0.9, 1.4], mooshroom: [0.9, 1.4], pig: [0.9, 0.9], sheep: [0.9, 1.3], chicken: [0.5, 0.7], horse: [1.4, 1.6],
  wolf: [0.6, 0.85], cat: [0.6, 0.7], villager_v2: [0.6, 1.9], iron_golem: [1.4, 2.7], bat: [0.5, 0.9],
  squid: [0.8, 0.8], cod: [0.5, 0.3], salmon: [0.7, 0.4], player: [0.6, 1.8],
};

// Mobs con silueta propia: [nombre, escala]. El orden coincide con el paquete de recursos
const SILUETAS = [["zombie", 1], ["husk", 1.06], ["drowned", 1], ["zombie_villager_v2", 0.94], ["skeleton", 1], ["stray", 1], ["bogged", 1], ["wither_skeleton", 1.2], ["creeper", 1], ["spider", 1], ["cave_spider", 0.7], ["enderman", 1], ["witch", 0.94], ["slime", 1], ["magma_cube", 1], ["silverfish", 1], ["endermite", 1], ["phantom", 1], ["blaze", 1], ["breeze", 1], ["creaking", 1], ["ghast", 4.5], ["guardian", 1], ["elder_guardian", 2.35], ["shulker", 1], ["vex", 1], ["pillager", 0.94], ["vindicator", 0.94], ["evocation_illager", 0.94], ["ravager", 1], ["piglin", 1], ["piglin_brute", 1], ["zombie_pigman", 1], ["hoglin", 1], ["zoglin", 1], ["warden", 1], ["wither", 2], ["player", 0.94], ["allay", 1.0], ["armadillo", 1.0], ["axolotl", 1.0], ["bat", 1.0], ["bee", 1.0], ["camel", 1.0], ["camel_husk", 1.0], ["cat", 1.0], ["chicken", 1.0], ["cod", 1.0], ["cow", 1.0], ["dolphin", 1.0], ["donkey", 0.87], ["fox", 1.0], ["frog", 1.0], ["glow_squid", 1.0], ["goat", 1.0], ["happy_ghast", 1.0], ["horse", 1.0], ["iron_golem", 1.0], ["copper_golem", 1.0], ["llama", 1.0], ["mooshroom", 1.0], ["mule", 0.92], ["ocelot", 1.0], ["panda", 1.0], ["parrot", 1.0], ["pig", 1.0], ["polar_bear", 1.2], ["pufferfish", 1.0], ["rabbit", 0.6], ["salmon", 1.0], ["sheep", 1.0], ["skeleton_horse", 1.0], ["sniffer", 1.0], ["snow_golem", 1.0], ["squid", 1.0], ["strider", 1.0], ["tadpole", 1.0], ["trader_llama", 1.0], ["tropicalfish", 1.0], ["turtle", 1.0], ["villager_v2", 0.9375], ["wandering_trader", 0.9375], ["wolf", 1.0], ["zombie_horse", 1.0], ["nautilus", 1.0], ["sulfur_cube", 1.0], ["ender_dragon", 1.0]];
const PASIVOS = new Set(["allay", "armadillo", "axolotl", "bat", "bee", "camel", "camel_husk", "cat", "chicken", "cod", "cow", "dolphin", "donkey", "fox", "frog", "glow_squid", "goat", "happy_ghast", "horse", "iron_golem", "copper_golem", "llama", "mooshroom", "mule", "ocelot", "panda", "parrot", "pig", "polar_bear", "pufferfish", "rabbit", "salmon", "sheep", "skeleton_horse", "sniffer", "snow_golem", "squid", "strider", "tadpole", "trader_llama", "tropicalfish", "turtle", "villager_v2", "wandering_trader", "wolf", "zombie_horse", "nautilus", "sulfur_cube", "ender_dragon"]);

function talla(mob) {
  let t = TALLAS[mob.typeId.replace("minecraft:", "")];
  if (!t) {
    let alto = 1;
    try {
      alto = mob.getHeadLocation().y - mob.location.y + 0.25;
    } catch {}
    t = [0.8, Math.max(0.4, alto)];
  }
  const k = mob.getComponent("minecraft:is_baby") ? 0.5 : 1;
  return t.map((v) => Math.min(16, Math.max(0.1, v * k)));
}

function categoria(mob, yo, c) {
  if (mob.typeId === "minecraft:player") return c.jugadores && mob.id !== yo.id ? JUGADOR : undefined;
  if (mob.typeId.startsWith("titan:xray") || mob.typeId === "minecraft:armor_stand" || !mob.getComponent("minecraft:health")) return undefined;
  if (PASIVOS.has(mob.typeId.replace("minecraft:", ""))) return c.pacificos ? PACIFICO : undefined;
  const conSilueta = SILUETAS.some(([n]) => "minecraft:" + n === mob.typeId);
  if (conSilueta || mob.getComponent("minecraft:type_family")?.hasTypeFamily("monster")) return c.hostiles ? HOSTIL : undefined;
  return c.pacificos ? PACIFICO : undefined;
}

function buscarMobs() {
  const quiero = new Map();
  for (const p of world.getAllPlayers()) {
    const c = leer(p);
    if (!p.isValid || !c.on || !(c.hostiles || c.pacificos || c.jugadores)) continue;
    const alcance = Math.min(40, c.radio * 2);
    let n = 0;
    // closest ordena del más cercano al más lejano
    for (const mob of p.dimension.getEntities({ location: p.location, closest: 200 })) {
      const d = Math.hypot(mob.location.x - p.location.x, mob.location.y - p.location.y, mob.location.z - p.location.z);
      if (d > alcance || n >= MAX_MOBS) break;
      const tipo = categoria(mob, p, c);
      if (tipo === undefined) continue;
      quiero.set(mob.id, { mob, tipo });
      n++;
    }
  }
  for (const [id, s] of seguidos) {
    if (quiero.has(id) && s.mob.isValid && s.caja.isValid && s.caja.dimension.id === s.mob.dimension.id) continue;
    if (s.caja.isValid) s.caja.remove();
    seguidos.delete(id);
  }
  for (const [id, { mob, tipo }] of quiero) {
    if (seguidos.has(id)) continue;
    try {
      const nombre = mob.typeId.replace("minecraft:", "");
      const modelo = SILUETAS.findIndex(([n]) => n === nombre);
      const caja = mob.dimension.spawnEntity(modelo < 0 ? ENTIDAD : "titan:xray_mob_" + nombre, mob.location);
      if (modelo < 0) {
        const [ancho, alto] = talla(mob);
        caja.setProperty("titan:tipo", tipo);
        caja.setProperty("titan:ancho", ancho);
        caja.setProperty("titan:alto", alto);
      } else {
        let escala = SILUETAS[modelo][1];
        if (mob.getComponent("minecraft:is_baby")) escala *= 0.5;
        if (nombre === "slime" || nombre === "magma_cube") escala *= mob.getComponent("minecraft:variant")?.value ?? 1;
        caja.setProperty("titan:tipo", tipo === JUGADOR ? 1 : 0);
        caja.setProperty("titan:escala", Math.min(16, Math.max(0.1, escala)));
      }
      seguidos.set(id, { mob, caja });
    } catch {}
  }
}

function moverCajas() {
  for (const [id, { mob, caja }] of seguidos) {
    try {
      if (mob.isValid && caja.isValid) {
        const antes = caja.location, ahora = mob.location;
        const andando = Math.hypot(ahora.x - antes.x, ahora.z - antes.z) > 0.02;
        if (caja.typeId.startsWith("titan:xray_mob") && caja.getProperty("titan:andando") !== andando) caja.setProperty("titan:andando", andando);
        caja.teleport(ahora, { rotation: mob.getRotation() });
      }
      else {
        if (caja.isValid) caja.remove();
        seguidos.delete(id);
      }
    } catch {}
  }
}

world.afterEvents.worldLoad.subscribe(() => {
  system.runInterval(buscarMobs, 10);
  system.runInterval(moverCajas, 1);
});
