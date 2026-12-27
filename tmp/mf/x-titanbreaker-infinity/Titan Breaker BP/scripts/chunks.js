// TITAN BREAKER ∞ - Visor de chunks: bordes de chunk y chunks de slime

import { world, system, MolangVariableMap, CommandPermissionLevel, CustomCommandStatus } from "@minecraft/server";
import { ModalFormData, FormCancelationReason } from "@minecraft/server-ui";

const KEY = "titan:chunks";
const REFRESCO = 20; // ticks entre cada dibujado
const VIDA = 1.15; // segundos que dura cada punto (un poco más que el refresco para que no parpadee)
const MAX_TRAMOS = 2500;

const COLOR = {
  actual: [1.0, 0.85, 0.1],
  vecino: [0.45, 0.75, 1.0],
  slime: [0.25, 1.0, 0.3],
  nivel: [1.0, 0.55, 0.15], // líneas cada 16 bloques de altura (subchunks)
};

// ---------- Chunks de slime (Bedrock) ----------
// Un chunk es de slime si el primer número del generador Mersenne Twister, con semilla
// (x * 0x1F1F1F1F) ^ z, es múltiplo de 10. En Bedrock no depende de la semilla del mundo.

export function mtPrimero(seed) {
  const mt = new Uint32Array(398);
  mt[0] = seed >>> 0;
  for (let i = 1; i < 398; i++) {
    const prev = (mt[i - 1] ^ (mt[i - 1] >>> 30)) >>> 0;
    mt[i] = (Math.imul(1812433253, prev) + i) >>> 0;
  }
  const y = ((mt[0] & 0x80000000) | (mt[1] & 0x7fffffff)) >>> 0;
  let v = (mt[397] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0)) >>> 0;
  v ^= v >>> 11;
  v ^= (v << 7) & 0x9d2c5680;
  v ^= (v << 15) & 0xefc60000;
  v ^= v >>> 18;
  return v >>> 0;
}

const cacheSlime = new Map();
export function esSlime(cx, cz) {
  const k = `${cx},${cz}`;
  let r = cacheSlime.get(k);
  if (r === undefined) {
    r = mtPrimero((Math.imul(cx, 0x1f1f1f1f) ^ cz) >>> 0) % 10 === 0;
    if (cacheSlime.size > 20000) cacheSlime.clear();
    cacheSlime.set(k, r);
  }
  return r;
}

// Chunk de slime más cercano (en chunks, espiral por anillos)
export function slimeCercano(cx, cz, maxR = 40) {
  if (esSlime(cx, cz)) return { cx, cz, d: 0 };
  for (let r = 1; r <= maxR; r++) {
    let mejor;
    for (let dx = -r; dx <= r; dx++) {
      for (let dz = -r; dz <= r; dz++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        if (!esSlime(cx + dx, cz + dz)) continue;
        const d = dx * dx + dz * dz;
        if (!mejor || d < mejor.d) mejor = { cx: cx + dx, cz: cz + dz, d };
      }
    }
    if (mejor) return mejor;
  }
  return undefined;
}

// ---------- Configuración ----------

function leer(p) {
  const base = { on: false, slime: true, radio: 1, radioSlime: 3, info: true };
  try {
    return { ...base, ...JSON.parse(p.getDynamicProperty(KEY) ?? "{}") };
  } catch {
    return base;
  }
}

function guardar(p, c) {
  p.setDynamicProperty(KEY, JSON.stringify(c));
}

// ---------- Qué puntos dibujar ----------

// Devuelve tramos rectos: {x,y,z (centro), p (partícula), w, h (medio ancho y medio alto), c (color)}
export function lineas(c, px, py, pz, overworld) {
  const out = [];
  const cx = Math.floor(px / 16), cz = Math.floor(pz / 16);
  const y0 = Math.floor(py);
  const G = 0.04; // medio grosor
  const push = (t) => {
    if (out.length < MAX_TRAMOS) out.push(t);
  };
  const vertical = (x, z, col) => {
    for (let y = y0 - 8; y < y0 + 16; y += 4) push({ x, y: y + 2, z, p: "titan:linea_v", w: G, h: 2, c: col });
  };
  // Cada tramo horizontal usa dos caras cruzadas (y sus reversos) para verse desde cualquier lado
  const cara = (x, y, z, p, w, h, col) => {
    push({ x, y, z, p, w, h, c: col });
    push({ x, y, z, p, w: -w, h, c: col });
  };
  const borde = (i, j, y, col) => {
    const x0 = i * 16, z0 = j * 16;
    for (let t = 2; t < 16; t += 4) {
      for (const z of [z0, z0 + 16]) {
        cara(x0 + t, y, z, "titan:linea_xz", 2, G, col);
        cara(x0 + t, y, z, "titan:linea_xy", 2, G, col);
      }
      for (const x of [x0, x0 + 16]) {
        cara(x, y, z0 + t, "titan:linea_xz", G, 2, col);
        cara(x, y, z0 + t, "titan:linea_yz", 2, G, col);
      }
    }
  };
  const slime = (a, b) => overworld && c.slime && esSlime(a, b);

  // Borde del chunk actual: a tu altura y cada 16 bloques de altura
  borde(cx, cz, y0 + 1, slime(cx, cz) ? COLOR.slime : COLOR.actual);
  for (let m = Math.floor((y0 - 16) / 16) * 16; m <= y0 + 16; m += 16) borde(cx, cz, m + 0.02, COLOR.nivel);

  // Columnas en las esquinas
  const R = c.radio;
  for (let i = cx - R; i <= cx + R + 1; i++)
    for (let j = cz - R; j <= cz + R + 1; j++) {
      const toca = i >= cx && i <= cx + 1 && j >= cz && j <= cz + 1;
      vertical(i * 16, j * 16, toca ? COLOR.actual : COLOR.vecino);
    }

  // Chunks de slime a la redonda
  if (overworld && c.slime) {
    const S = c.radioSlime;
    for (let i = cx - S; i <= cx + S; i++)
      for (let j = cz - S; j <= cz + S; j++) {
        if ((i === cx && j === cz) || !esSlime(i, j)) continue;
        borde(i, j, y0 + 1.05, COLOR.slime);
        for (const [ax, az] of [[0, 0], [16, 0], [0, 16], [16, 16]]) vertical(i * 16 + ax, j * 16 + az, COLOR.slime);
      }
  }
  return out;
}

// ---------- Dibujado ----------

const ocupados = new Set();
let avisado = false;

// El juego solo deja dibujar partículas en chunks cargados (dentro de tu distancia de simulación).
// Los puntos que caen fuera se saltan en vez de cortar todo el dibujado.
function* dibujar(p) {
  try {
    if (!p.isValid) return;
    const c = leer(p);
    if (!c.on) return;
    const l = p.location;
    const lista = lineas(c, l.x, l.y, l.z, p.dimension.id === "minecraft:overworld");
    const mapas = new Map();
    const malos = new Set(); // chunks que no se pueden dibujar en esta pasada
    const clave = (x, z) => `${Math.floor(x / 16)},${Math.floor(z / 16)}`;
    let n = 0;
    for (const q of lista) {
      const k = `${q.c.join(",")}|${q.w}|${q.h}`;
      let m = mapas.get(k);
      if (!m) {
        m = new MolangVariableMap();
        m.setColorRGB("variable.color", { red: q.c[0], green: q.c[1], blue: q.c[2] });
        m.setFloat("variable.w", q.w);
        m.setFloat("variable.h", q.h);
        m.setFloat("variable.life", VIDA);
        mapas.set(k, m);
      }
      // En el borde entre dos chunks se prueba también del lado de adentro
      const intentos = [[q.x, q.z]];
      if (q.x % 16 === 0 || q.z % 16 === 0) intentos.push([q.x - 0.05, q.z - 0.05]);
      for (const [x, z] of intentos) {
        const ck = clave(x, z);
        if (malos.has(ck)) continue;
        try {
          p.spawnParticle(q.p, { x, y: q.y, z }, m);
          break;
        } catch (e) {
          malos.add(ck);
          if (!avisado && !String(e).includes("nloaded")) {
            avisado = true;
            console.warn("[TitanBreaker] chunks: " + e);
          }
        }
      }
      if (++n % 80 === 0) yield; // reparte el trabajo entre ticks
    }
  } catch (e) {
    console.warn("[TitanBreaker] chunks: " + e);
  } finally {
    ocupados.delete(p.id);
  }
}

world.afterEvents.worldLoad.subscribe(() => {
  system.runInterval(() => {
    for (const p of world.getAllPlayers()) {
      if (ocupados.has(p.id)) continue;
      try {
        if (!leer(p).on) continue;
        ocupados.add(p.id);
        system.runJob(dibujar(p));
      } catch {}
    }
  }, REFRESCO);

});

world.afterEvents.playerLeave.subscribe(({ playerId }) => ocupados.delete(playerId));

// ---------- Menú ----------

function direccion(dx, dz) {
  const a = (Math.atan2(dz, dx) * 180) / Math.PI; // 0° = este, 90° = sur
  const nombres = ["este", "sureste", "sur", "suroeste", "oeste", "noroeste", "norte", "noreste"];
  return nombres[((Math.round(a / 45) % 8) + 8) % 8];
}

function mensajeSlime(p) {
  if (p.dimension.id !== "minecraft:overworld") return "§eLos chunks de slime solo se calculan en el Overworld.";
  const l = p.location;
  const cx = Math.floor(l.x / 16), cz = Math.floor(l.z / 16);
  const s = slimeCercano(cx, cz);
  if (!s) return "§eNo encontré chunks de slime cerca.";
  if (s.d === 0) return "§aEstás dentro de un chunk de slime. §7Los slimes aparecen bajo la altura Y=40.";
  const x = s.cx * 16 + 8, z = s.cz * 16 + 8;
  const dist = Math.round(Math.hypot(x - l.x, z - l.z));
  return `§aChunk de slime más cercano: §f${s.cx}, ${s.cz} §7(centro X ${x}, Z ${z}) §a- a ${dist} bloques al ${direccion(x - l.x, z - l.z)}. §7Aparecen bajo Y=40.`;
}

export async function abrirChunks(p, intentos = 0) {
  if (!p.isValid) return;
  const c = leer(p);
  const f = new ModalFormData().title("§l§aChunks").submitButton("Aplicar");
  f.toggle("§lVer bordes de chunks", { defaultValue: c.on });
  f.toggle("§aMarcar chunks de slime §7(Overworld)", { defaultValue: c.slime });
  f.slider("Chunks de borde alrededor", 1, 3, { defaultValue: c.radio, valueStep: 1 });
  f.slider("Alcance de slime (chunks)", 1, 6, { defaultValue: c.radioSlime, valueStep: 1 });
  f.toggle("Mostrar coordenadas del chunk en pantalla", { defaultValue: c.info });
  f.toggle("Decirme el chunk de slime más cercano", { defaultValue: false });
  const r = await f.show(p);
  if (r.canceled) {
    if (r.cancelationReason === FormCancelationReason.UserBusy && intentos < 20)
      system.runTimeout(() => abrirChunks(p, intentos + 1), 10);
    return;
  }
  const [on, slime, radio, radioSlime, info, buscar] = r.formValues;
  guardar(p, { on, slime, radio, radioSlime, info });
  p.sendMessage(on ? "§aChunks §2activado§a: amarillo = tu chunk, naranja = cada 16 de altura, verde = slime." : "§aChunks §cdesactivado");
  if (buscar) p.sendMessage(mensajeSlime(p));
}

system.beforeEvents.startup.subscribe(({ customCommandRegistry }) => {
  customCommandRegistry.registerCommand(
    { name: "titan:chunks", description: "Abre el visor de chunks y chunks de slime", permissionLevel: CommandPermissionLevel.Any, cheatsRequired: false },
    (origin) => {
      const p = origin.sourceEntity;
      if (p?.typeId === "minecraft:player") system.run(() => abrirChunks(p));
      return { status: CustomCommandStatus.Success };
    }
  );
});
