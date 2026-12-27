import {
  world,
  system,
  ItemStack,
  ItemLockMode,
  ScriptEventSource,
  MolangVariableMap,
  CommandPermissionLevel,
  CustomCommandStatus,
} from "@minecraft/server";
import {
  ActionFormData,
  ModalFormData,
  FormCancelationReason,
} from "@minecraft/server-ui";

// ---------------------------------------------------------------------------
// Configuración
// ---------------------------------------------------------------------------
const CONTROL_ID = "titan:control"; // ítem personalizado (items/control.json)
const LIST_PROP = "titan:wp_list"; // formato viejo (una sola propiedad), se migra solo
const CHUNK_COUNT_PROP = "titan:wp_list_n"; // formato nuevo: la lista se parte en bloques
const CHUNK_PROP = "titan:wp_list_"; // wp:list_0, wp:list_1, ...
const CHUNK_SIZE = 30000; // las propiedades de texto aceptan como máximo 32767 caracteres
const GIVEN_PROP = "titan:wp_given";
const MAX_WAYPOINTS = 1700;
const MAX_NAME = 24;
const PAGE_SIZE = 15; // waypoints por página en el menú

// Coordenadas personalizadas
const MAX_COORD = 30000000;
const MIN_Y = -64;
const MAX_Y = 320;
const DEFAULT_Y = 64; // altura usada para dibujar mientras la Y real se desconoce

// Ritmo de dibujo
const TICK_INTERVAL = 2; // se redibuja cada 2 ticks (0.1 s)
const SPAWN_BUDGET = 400; // partículas máximas por jugador en cada pasada (si hay lag, bájalo)
const MAX_LABELS = 40; // letras máximas dibujadas a la vez (las más cercanas frente a ti)

// Letra flotante: para que se vea a través de los bloques no se dibuja donde está
// el waypoint, sino sobre la línea ojo → waypoint, a LABEL_DIST bloques de tu cámara.
// Más cerca = menos bloques se interponen, pero se ve más a saltos al caminar; más lejos = más suave.
const FAR_DIST = 48; // hasta esta distancia la letra queda FIJA sobre el waypoint (estable); más lejos se dibuja a 48 bloques en su dirección
const LIFE_NEAR = 0.3; // vida de la partícula fija (se solapa consigo misma sin verse doble)
const LIFE_FAR = 0.11; // vida de la partícula de waypoints lejanos (apenas más que el intervalo)
const LABEL_SCALE = 0.05; // tamaño aparente de la letra (sube este valor para letras más grandes)
const LABEL_MIN_SIZE = 0.01;
const LABEL_HEIGHT = 3; // altura de la letra sobre el waypoint
const VIEW_CULL = 0.1; // no se dibuja lo que queda detrás de ti (coseno con hacia dónde miras)

// Atlas de letras (debe coincidir con el resource pack): celdas de 64 px, 7 columnas
const ATLAS_COLS = 7;
const ATLAS_CELL = 64;
const UNKNOWN_CELL = 37;
const M_CELL = 38; // la "m" de metros

// Distancia en metros bajo la letra
const DIST_TEXT_SCALE = 0.55; // tamaño de los números respecto a la letra

const DIM_NAMES = {
  "minecraft:overworld": "Overworld",
  "minecraft:nether": "Nether",
  "minecraft:the_end": "End",
};

const DIM_OPTIONS = [
  { name: "Dimensión actual", id: null },
  { name: "Overworld", id: "minecraft:overworld" },
  { name: "Nether", id: "minecraft:nether" },
  { name: "End", id: "minecraft:the_end" },
];

const busy = new Set();

// ---------------------------------------------------------------------------
// Almacenamiento (por jugador, persistente en el mundo)
// ---------------------------------------------------------------------------
const listCache = new Map();

function loadList(player) {
  const cached = listCache.get(player.id);
  if (cached) return cached;

  let list = [];
  try {
    const count = player.getDynamicProperty(CHUNK_COUNT_PROP);
    let raw;
    if (typeof count === "number") {
      raw = "";
      for (let i = 0; i < count; i++) {
        raw += player.getDynamicProperty(CHUNK_PROP + i) ?? "";
      }
    } else {
      raw = player.getDynamicProperty(LIST_PROP); // formato viejo
    }
    if (typeof raw === "string" && raw.length > 0) list = JSON.parse(raw);
  } catch {
    list = [];
  }
  if (!Array.isArray(list)) list = [];
  listCache.set(player.id, list);
  return list;
}

// Una propiedad de texto no pasa de 32767 caracteres, así que la lista se parte en bloques.
function saveList(player, list) {
  listCache.set(player.id, list);
  const raw = JSON.stringify(list);
  const oldCount = player.getDynamicProperty(CHUNK_COUNT_PROP);
  const count = Math.ceil(raw.length / CHUNK_SIZE);

  for (let i = 0; i < count; i++) {
    player.setDynamicProperty(CHUNK_PROP + i, raw.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE));
  }
  if (typeof oldCount === "number") {
    for (let i = count; i < oldCount; i++) player.setDynamicProperty(CHUNK_PROP + i, undefined);
  }
  player.setDynamicProperty(CHUNK_COUNT_PROP, count);
  player.setDynamicProperty(LIST_PROP, undefined); // ya migrado
}

world.afterEvents.playerLeave.subscribe(({ playerId }) => {
  listCache.delete(playerId);
});

function dimName(id) {
  return DIM_NAMES[id] ?? id.replace("minecraft:", "");
}

function coordText(wp) {
  return `${wp.x}, ${wp.y ?? "auto"}, ${wp.z}`;
}

function cleanName(text, fallback) {
  const name = String(text ?? "")
    .replace(/§./g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NAME);
  return name.length > 0 ? name : fallback;
}

// ---------------------------------------------------------------------------
// Letras
// ---------------------------------------------------------------------------
// Primera letra o número del texto (sin acentos). Si no hay, "?".
function initialOf(text) {
  const plain = String(text)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");
  const m = /[A-Za-z0-9]/.exec(plain);
  return m ? m[0].toUpperCase() : "?";
}

function glyphCell(ch) {
  if (ch >= "A" && ch <= "Z") return ch.charCodeAt(0) - 65;
  if (ch >= "0" && ch <= "9") return 26 + (ch.charCodeAt(0) - 48);
  return UNKNOWN_CELL;
}

function cellUV(cell) {
  return {
    u: (cell % ATLAS_COLS) * ATLAS_CELL,
    v: Math.floor(cell / ATLAS_COLS) * ATLAS_CELL,
  };
}

// ---------------------------------------------------------------------------
// Terreno seguro para waypoints sin altura (Y automática)
// ---------------------------------------------------------------------------
function findSafeY(dimension, x, z, dimId) {
  if (dimId === "minecraft:nether") {
    for (let y = 120; y > 5; y--) {
      const feet = dimension.getBlock({ x, y, z });
      const head = dimension.getBlock({ x, y: y + 1, z });
      const below = dimension.getBlock({ x, y: y - 1, z });
      if (feet?.isAir && head?.isAir && below && !below.isAir && !below.isLiquid) {
        return y;
      }
    }
    return null;
  }
  const top = dimension.getTopmostBlock({ x, z });
  return top ? top.y + 1 : null;
}

// Si el chunk ya está cargado, fija la Y real del waypoint y la guarda.
function resolveY(player, wp) {
  if (wp.y !== null && wp.y !== undefined) return;
  try {
    const y = findSafeY(world.getDimension(wp.dim), wp.x, wp.z, wp.dim);
    if (y !== null) {
      wp.y = y;
      saveList(player, loadList(player));
    }
  } catch {
    /* chunk sin cargar todavía */
  }
}

// ---------------------------------------------------------------------------
// Dibujo de la letra y la distancia de cada waypoint (solo las ve el dueño)
// ---------------------------------------------------------------------------
let labelVars;

// Ejes de la cámara (derecha y arriba) a partir de hacia dónde mira el jugador
function cameraBasis(view) {
  let rx = -view.z;
  let rz = view.x;
  const len = Math.hypot(rx, rz);
  if (len < 1e-4) {
    rx = 1;
    rz = 0;
  } else {
    rx /= len;
    rz /= len;
  }
  const right = { x: rx, y: 0, z: rz };
  const up = {
    x: right.y * view.z - right.z * view.y,
    y: right.z * view.x - right.x * view.z,
    z: right.x * view.y - right.y * view.x,
  };
  return { right, up };
}

// Pone una partícula del atlas. size = tamaño en bloques, rgb = tinte.
let currentLife = LIFE_NEAR;
function setVars(cell, size, rgb, alpha = 1) {
  const { u, v } = cellUV(cell);
  labelVars.setFloat("variable.life", currentLife);
  labelVars.setFloat("variable.a", alpha);
  labelVars.setFloat("variable.u", u);
  labelVars.setFloat("variable.v", v);
  labelVars.setFloat("variable.size", size);
  labelVars.setFloat("variable.r", rgb.r);
  labelVars.setFloat("variable.g", rgb.g);
  labelVars.setFloat("variable.b", rgb.b);
}

const WHITE = { r: 1, g: 1, b: 1 };

// Escribe "1250m" centrado debajo de la letra, con las mismas letras de marco negro.
// Devuelve cuántas partículas usó.
function drawDistance(player, pos, basis, size, meters) {
  const text = `${meters}m`;
  const ds = size * DIST_TEXT_SCALE;
  const advance = ds * 1.2;
  const down = size * 1.3;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    setVars(ch === "m" ? M_CELL : glyphCell(ch), ds, WHITE);
    const off = (i - (text.length - 1) / 2) * advance;
    player.spawnParticle(
      "titan:wp_label",
      {
        x: pos.x + basis.right.x * off - basis.up.x * down,
        y: pos.y + basis.right.y * off - basis.up.y * down,
        z: pos.z + basis.right.z * off - basis.up.z * down,
      },
      labelVars
    );
  }
  return text.length;
}

function normalize(x, y, z) {
  const l = Math.hypot(x, y, z) || 1;
  return { x: x / l, y: y / l, z: z / l };
}

world.afterEvents.worldLoad.subscribe(() =>
 system.runInterval(() => {
  labelVars ??= new MolangVariableMap();

  for (const player of world.getAllPlayers()) {
    try {
      const list = loadList(player);
      const dimId = player.dimension.id;
      const eye = player.getHeadLocation();
      const loc = player.location;
      const view = player.getViewDirection();
      const basis = cameraBasis(view);
      let budget = SPAWN_BUDGET;

      // Todos los waypoints de esta dimensión, del más cercano al más lejano
      const all = [];
      for (const wp of list) {
        if (wp.dim !== dimId) continue;
        const dist = Math.hypot(loc.x - wp.x, loc.z - wp.z);
        // Waypoints sin altura: se fija la Y real cuando el terreno ya está cargado
        if ((wp.y === null || wp.y === undefined) && dist <= 128) resolveY(player, wp);
        all.push({ wp, dist });
      }
      all.sort((a, b) => a.dist - b.dist);

      // Letra y distancia: solo de los que quedan frente a ti (los de atrás no se ven)
      const entries = [];
      for (const { wp, dist } of all) {
        const tx = wp.x + 0.5;
        const ty = (wp.y ?? DEFAULT_Y) + LABEL_HEIGHT;
        const tz = wp.z + 0.5;
        const dx = tx - eye.x;
        const dy = ty - eye.y;
        const dz = tz - eye.z;
        const len = Math.hypot(dx, dy, dz) || 1;
        const dir = { x: dx / len, y: dy / len, z: dz / len };
        if (dir.x * view.x + dir.y * view.y + dir.z * view.z < VIEW_CULL) continue;

        // Cerca: la letra queda quieta en el waypoint. Lejos: a FAR_DIST en esa dirección.
        const near = len <= FAR_DIST;
        const d = near ? len : FAR_DIST;
        entries.push({
          wp,
          dist,
          near,
          pos: near
            ? { x: tx, y: ty, z: tz }
            : { x: eye.x + dir.x * d, y: eye.y + dir.y * d, z: eye.z + dir.z * d },
          size: Math.max(LABEL_MIN_SIZE, LABEL_SCALE * d),
          basis: cameraBasis(dir),
        });
        if (entries.length >= MAX_LABELS) break;
      }

      // La letra de cada uno (blanca con marco negro)
      for (const e of entries) {
        if (budget <= 0) break;
        currentLife = e.near ? LIFE_NEAR : LIFE_FAR;
        setVars(glyphCell(initialOf(e.wp.name)), e.size, WHITE);
        player.spawnParticle("titan:wp_label", e.pos, labelVars);
        e.drawn = true;
        budget--;
      }

      // La distancia en metros bajo cada letra
      for (const e of entries) {
        if (budget <= 0) break;
        if (!e.drawn) break;
        currentLife = e.near ? LIFE_NEAR : LIFE_FAR;
        budget -= drawDistance(player, e.pos, e.basis, e.size, Math.round(e.dist));
      }
    } catch {
      /* jugador cargando o dimensión no disponible */
    }
  }
}, TICK_INTERVAL)
);

// ---------------------------------------------------------------------------
// Utilidades de formularios
// ---------------------------------------------------------------------------
async function show(form, player, tries = 0) {
  const res = await form.show(player);
  if (
    res.canceled &&
    res.cancelationReason === FormCancelationReason.UserBusy &&
    tries < 20
  ) {
    await new Promise((resolve) => system.runTimeout(resolve, 10));
    return show(form, player, tries + 1);
  }
  return res;
}

async function run(player, fn) {
  if (busy.has(player.id)) return;
  busy.add(player.id);
  try {
    await fn();
  } catch (e) {
    console.warn(`[Waypoints] ${e}`);
  } finally {
    busy.delete(player.id);
  }
}

// Lee una coordenada escrita por el jugador. Vacío = { empty: true }.
function parseCoord(text, min, max) {
  const t = String(text ?? "").trim().replace(",", ".");
  if (t === "") return { empty: true };
  const n = Number(t);
  if (!Number.isFinite(n) || n < min || n > max) return { invalid: true };
  return { value: Math.floor(n) };
}

// ---------------------------------------------------------------------------
// Menús
// ---------------------------------------------------------------------------
async function mainMenu(player) {
  let page = 0;
  let query = "";

  while (true) {
    const list = loadList(player);
    const q = query.toLowerCase();

    // Índices (en la lista completa) de los waypoints que coinciden con la búsqueda
    const matches = [];
    list.forEach((w, i) => {
      if (!q || w.name.toLowerCase().includes(q)) matches.push(i);
    });
    const pages = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
    page = Math.min(page, pages - 1);
    const slice = matches.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

    let body = `Tienes §f${list.length}/${MAX_WAYPOINTS}§r waypoints guardados.`;
    if (query) body += `\n§7Búsqueda: §f"${query}"§7 (${matches.length} resultados)`;
    if (pages > 1) body += `\n§7Página §f${page + 1}/${pages}`;

    const form = new ActionFormData().title("§lWaypoints").body(body);
    const actions = [];
    const add = (label, action) => {
      form.button(label);
      actions.push(action);
    };

    add("§2+ Crear waypoint", { t: "create" });
    add(query ? "§eCambiar búsqueda" : "Buscar por nombre", { t: "search" });
    if (query) add("Quitar búsqueda", { t: "clear" });
    if (page > 0) add("§7< Página anterior", { t: "prev" });

    for (const i of slice) {
      const w = list[i];
      add(`${w.name}\n§7${dimName(w.dim)} · ${coordText(w)}`, { t: "open", index: i });
    }

    if (page < pages - 1) add("§7Página siguiente >", { t: "next" });

    const res = await show(form, player);
    if (res.canceled) return;

    const action = actions[res.selection];
    switch (action?.t) {
      case "create":
        await createWaypoint(player);
        break;
      case "search": {
        const sform = new ModalFormData()
          .title("Buscar waypoint")
          .textField("Nombre que contiene (vacío = ver todos)", "Ej. casa", { defaultValue: String(query ?? "") });
        const sres = await show(sform, player);
        if (!sres.canceled) {
          query = cleanName(sres.formValues?.[0], "");
          page = 0;
        }
        break;
      }
      case "clear":
        query = "";
        page = 0;
        break;
      case "prev":
        page--;
        break;
      case "next":
        page++;
        break;
      case "open": {
        const closeAll = await waypointMenu(player, action.index);
        if (closeAll) return;
        break;
      }
    }
  }
}

// prefill: valores escritos antes, para no perderlos si hubo un error
async function createWaypoint(player, prefill = {}) {
  const list = loadList(player);
  if (list.length >= MAX_WAYPOINTS) {
    player.sendMessage(
      `§cLlegaste al límite de ${MAX_WAYPOINTS} waypoints. Elimina alguno primero.`
    );
    return;
  }

  const fallback = `Waypoint ${list.length + 1}`;
  const form = new ModalFormData()
    .title("Nuevo waypoint")
    .textField("Nombre", `Ej. ${fallback}`, { defaultValue: String(prefill.name ?? "") })
    .dropdown(
      "Dimensión (solo si escribes coordenadas)",
      DIM_OPTIONS.map((d) => d.name),
      { defaultValueIndex: Number(prefill.dim ?? 0) }
    )
    .textField("X (opcional, vacío = tu posición)", "Ej. 1200", { defaultValue: String(prefill.x ?? "") })
    .textField("Y (opcional, vacío = altura automática)", "Ej. 64", { defaultValue: String(prefill.y ?? "") })
    .textField("Z (opcional)", "Ej. -350", { defaultValue: String(prefill.z ?? "") });

  const res = await show(form, player);
  if (res.canceled) return;

  const [rawName, dimIndex, xText, yText, zText] = res.formValues ?? [];

  const entered = {
    name: rawName,
    dim: dimIndex,
    x: xText,
    y: yText,
    z: zText,
  };

  const xr = parseCoord(xText, -MAX_COORD, MAX_COORD);
  const yr = parseCoord(yText, MIN_Y, MAX_Y);
  const zr = parseCoord(zText, -MAX_COORD, MAX_COORD);

  if (xr.invalid || zr.invalid) {
    player.sendMessage("§cX y Z deben ser números válidos (ej. 1200 o -350).");
    return createWaypoint(player, entered);
  }
  if (yr.invalid) {
    player.sendMessage(`§cY debe ser un número entre ${MIN_Y} y ${MAX_Y}.`);
    return createWaypoint(player, entered);
  }
  if (xr.empty !== zr.empty) {
    player.sendMessage("§cSi usas coordenadas, escribe X y Z (o deja ambas vacías).");
    return createWaypoint(player, entered);
  }

  const loc = player.location;
  let x, y, z, dim;
  if (xr.empty && zr.empty) {
    // Sin coordenadas: se usa donde estás parado
    x = Math.floor(loc.x);
    z = Math.floor(loc.z);
    y = yr.empty ? Math.floor(loc.y) : yr.value;
    dim = player.dimension.id;
  } else {
    x = xr.value;
    z = zr.value;
    y = yr.empty ? null : yr.value; // null = altura automática al teletransportar
    dim = DIM_OPTIONS[dimIndex]?.id ?? player.dimension.id;
  }

  const name = cleanName(rawName, fallback);

  list.push({
    id: Date.now().toString(36),
    name,
    dim,
    x,
    y,
    z,
  });
  saveList(player, list);

  player.sendMessage(
    `§aWaypoint §f${name}§a creado en §f${dimName(dim)} ${x}, ${y ?? "auto"}, ${z}§a.`
  );
}

// Devuelve true si hay que cerrar todos los menús (por ejemplo al teletransportar).
async function waypointMenu(player, index) {
  const wp = loadList(player)[index];
  if (!wp) return false;

  let distText = "otra dimensión";
  if (wp.dim === player.dimension.id) {
    const d = Math.hypot(player.location.x - wp.x, player.location.z - wp.z);
    distText = `${Math.round(d)} bloques`;
  }

  const form = new ActionFormData()
    .title(wp.name)
    .body(
      `§7Dimensión: §f${dimName(wp.dim)}\n` +
        `§7Coordenadas: §f${coordText(wp)}\n` +
        `§7Distancia: §f${distText}`
    )
    .button("§aTeletransportarme")
    .button("Renombrar")
    .button("§cEliminar")
    .button("Volver");

  const res = await show(form, player);
  if (res.canceled) return true;

  switch (res.selection) {
    case 0:
      teleportTo(player, wp);
      return true;
    case 1:
      await renameWaypoint(player, wp.id);
      return false;
    case 2:
      await deleteWaypoint(player, wp.id);
      return false;
    default:
      return false;
  }
}

async function renameWaypoint(player, id) {
  const list = loadList(player);
  const wp = list.find((w) => w.id === id);
  if (!wp) return;

  // El nombre actual solo se muestra como ejemplo; si lo dejas vacío no cambia.
  const form = new ModalFormData()
    .title("Renombrar waypoint")
    .textField("Nuevo nombre (vacío = no cambiar)", wp.name, { defaultValue: "" });

  const res = await show(form, player);
  if (res.canceled) return;

  wp.name = cleanName(res.formValues?.[0], wp.name);
  saveList(player, list);
  player.sendMessage(`§aWaypoint renombrado a §f${wp.name}§a.`);
}

async function deleteWaypoint(player, id) {
  const list = loadList(player);
  const wp = list.find((w) => w.id === id);
  if (!wp) return;

  const form = new ActionFormData()
    .title("Eliminar waypoint")
    .body(`¿Seguro que quieres eliminar §f${wp.name}§r?`)
    .button("§cSí, eliminar")
    .button("Cancelar");

  const res = await show(form, player);
  if (res.canceled || res.selection !== 0) return;

  saveList(
    player,
    list.filter((w) => w.id !== id)
  );
  player.sendMessage(`§eWaypoint §f${wp.name}§e eliminado.`);
}

// ---------------------------------------------------------------------------
// Teletransportación
// ---------------------------------------------------------------------------
function addSafetyEffects(player, seconds) {
  try {
    player.addEffect("slow_falling", seconds * 20, { amplifier: 0, showParticles: false });
    player.addEffect("resistance", seconds * 20, { amplifier: 4, showParticles: false });
    player.addEffect("fire_resistance", seconds * 20, { amplifier: 0, showParticles: false });
  } catch {
    /* no crítico */
  }
}

function teleportTo(player, wp) {
  let dimension;
  try {
    dimension = world.getDimension(wp.dim);
  } catch {
    player.sendMessage("§cNo se encontró la dimensión de ese waypoint.");
    return;
  }

  if (wp.y === null || wp.y === undefined) {
    teleportAuto(player, wp, dimension);
    return;
  }

  player.teleport(
    { x: wp.x + 0.5, y: wp.y, z: wp.z + 0.5 },
    { dimension, keepVelocity: false }
  );
  addSafetyEffects(player, 5);
  player.playSound("mob.endermen.portal");
  player.sendMessage(`§aTeletransportado a §f${wp.name}§a.`);
}

// Waypoint sin Y: te lleva a esa X/Z, espera a que cargue el terreno y te deja
// en el suelo. Si no hay terreno (por ejemplo vacío del End), te regresa.
function teleportAuto(player, wp, dimension) {
  const origin = { location: player.location, dimension: player.dimension };
  const x = wp.x + 0.5;
  const z = wp.z + 0.5;
  const startY =
    wp.dim === "minecraft:nether" ? 120 : wp.dim === "minecraft:the_end" ? 100 : 250;

  player.teleport({ x, y: startY, z }, { dimension, keepVelocity: false });
  addSafetyEffects(player, 20);
  player.sendMessage("§eBuscando terreno seguro...");

  let tries = 0;
  const handle = system.runInterval(() => {
    tries++;
    try {
      if (player.isValid === false) {
        system.clearRun(handle);
        return;
      }

      let y = null;
      try {
        y = findSafeY(dimension, wp.x, wp.z, wp.dim);
      } catch {
        /* chunk sin cargar, se reintenta */
      }

      if (y !== null) {
        system.clearRun(handle);
        player.teleport({ x, y, z }, { dimension, keepVelocity: false });
        player.playSound("mob.endermen.portal");
        wp.y = y;
        saveList(player, loadList(player));
        player.sendMessage(`§aTeletransportado a §f${wp.name}§a.`);
        return;
      }

      if (tries >= 40) {
        system.clearRun(handle);
        player.teleport(origin.location, {
          dimension: origin.dimension,
          keepVelocity: false,
        });
        player.sendMessage(
          "§cNo encontré terreno seguro en esas coordenadas. Te regresé a donde estabas. Prueba escribiendo también la Y."
        );
      }
    } catch {
      if (tries >= 40) system.clearRun(handle);
    }
  }, 5);
}

// ---------------------------------------------------------------------------
// El control (ítem personalizado)
// ---------------------------------------------------------------------------
function hasControl(player) {
  const container = player.getComponent("inventory")?.container;
  if (!container) return false;
  for (let i = 0; i < container.size; i++) {
    const item = container.getItem(i);
    if (item?.typeId === CONTROL_ID) return true;
  }
  return false;
}

function giveControl(player) {
  const item = new ItemStack(CONTROL_ID, 1);
  item.setLore(["§7Usa el objeto para abrir el menú"]);
  item.lockMode = ItemLockMode.inventory;

  const container = player.getComponent("inventory")?.container;
  const leftover = container?.addItem(item);
  if (leftover) {
    player.dimension.spawnItem(leftover, player.location);
  }
}

world.afterEvents.itemUse.subscribe(({ source, itemStack }) => {
  if (itemStack.typeId === CONTROL_ID) {
    run(source, () => mainMenu(source));
  }
});

// Se entrega una vez al entrar por primera vez al mundo.
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (!initialSpawn || player.getDynamicProperty(GIVEN_PROP)) return;
  system.runTimeout(() => {
    if (!hasControl(player)) giveControl(player);
    player.setDynamicProperty(GIVEN_PROP, true);
    player.sendMessage("§bRecibiste el Control de Waypoints. Úsalo para abrir el menú.");
  }, 40);
});

// Para recuperarlo si lo pierdes: /scriptevent titan:control
system.afterEvents.scriptEventReceive.subscribe(
  ({ id, sourceType, sourceEntity }) => {
    if (id !== "titan:control") return;
    if (
      sourceType !== ScriptEventSource.Entity ||
      sourceEntity?.typeId !== "minecraft:player"
    ) {
      return;
    }
    if (hasControl(sourceEntity)) {
      sourceEntity.sendMessage("§eYa tienes el Control de Waypoints.");
      return;
    }
    giveControl(sourceEntity);
  },
  { namespaces: ["titan"] }
);

// ---------------------------------------------------------------------------
// Acceso desde Titan Breaker (menú principal y comando)
// ---------------------------------------------------------------------------
export function abrirWaypoints(player) {
  return run(player, () => mainMenu(player));
}

system.beforeEvents.startup.subscribe(({ customCommandRegistry }) => {
  try {
    customCommandRegistry.registerCommand(
      {
        name: "titan:waypoints",
        description: "Abre el menú de waypoints",
        permissionLevel: CommandPermissionLevel.Any,
        cheatsRequired: false,
      },
      (origin) => {
        const player = origin.sourceEntity;
        if (!player || player.typeId !== "minecraft:player") {
          return { status: CustomCommandStatus.Failure, message: "Solo un jugador puede usar este comando." };
        }
        system.run(() => abrirWaypoints(player));
        return { status: CustomCommandStatus.Success };
      }
    );
  } catch {}
});
