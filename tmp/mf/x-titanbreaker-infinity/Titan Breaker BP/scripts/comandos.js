import {
  system,
  CommandPermissionLevel,
  CustomCommandStatus,
} from "@minecraft/server";
import { ActionFormData, ModalFormData, FormCancelationReason } from "@minecraft/server-ui";

// ===================== Configuración =====================
// Si pones una etiqueta (tag), solo los jugadores que la tengan podrán usar el menú de comandos.
// Ejemplo: "admin"  ->  /tag @s add admin
// Vacío = cualquier jugador puede usarlo.
const ETIQUETA_REQUERIDA = "";
const MAX_HISTORIAL = 50;
const PROP_HISTORIAL = "titan:historial";

// ===================== Utilidades =====================
const esperar = (ticks) => new Promise((res) => system.runTimeout(res, ticks));

function puedeUsar(player) {
  return ETIQUETA_REQUERIDA === "" || player.hasTag(ETIQUETA_REQUERIDA);
}

function leerHistorial(player) {
  try {
    const raw = player.getDynamicProperty(PROP_HISTORIAL);
    if (typeof raw !== "string") return [];
    const lista = JSON.parse(raw);
    return Array.isArray(lista) ? lista : [];
  } catch {
    return [];
  }
}

function guardarHistorial(player, lista) {
  player.setDynamicProperty(PROP_HISTORIAL, JSON.stringify(lista));
}

function agregarHistorial(player, comando) {
  const lista = leerHistorial(player).filter((c) => c !== comando);
  lista.unshift(comando);
  guardarHistorial(player, lista.slice(0, MAX_HISTORIAL));
}

// Muestra un formulario. Si el jugador tiene el chat abierto (UserBusy),
// reintenta hasta que se cierre.
async function mostrar(player, form, intentos = 60) {
  for (let i = 0; i < intentos; i++) {
    if (!player.isValid) return undefined;
    const r = await form.show(player);
    if (r.canceled && r.cancelationReason === FormCancelationReason.UserBusy) {
      await esperar(10);
      continue;
    }
    return r;
  }
  return undefined;
}

// Ejecuta el comando como el jugador. No activa trucos ni desactiva logros.
function ejecutar(player, comando) {
  agregarHistorial(player, comando);
  try {
    const res = player.runCommand(comando);
    if (res.successCount > 0) {
      player.sendMessage(`§a✔ §r/${comando}`);
    } else {
      player.sendMessage(`§e✖ El comando no tuvo efecto: §r/${comando}`);
    }
  } catch (e) {
    player.sendMessage(`§c✖ Comando inválido: §r/${comando}`);
  }
}

// ===================== Menús =====================
async function menuPrincipal(player) {
  const form = new ActionFormData()
    .title("§lEjecutar comandos")
    .body("¿Qué quieres hacer?")
    .button("Escribir comando")
    .button("Historial")
    .button("Volver");

  const r = await mostrar(player, form);
  if (!r || r.canceled) return;

  if (r.selection === 0) return escribirComando(player);
  if (r.selection === 1) return verHistorial(player);
  // selection === 2 -> Volver: cierra el menú
}

async function escribirComando(player) {
  const form = new ModalFormData()
    .title("Escribir comando")
    .textField("Comando (con o sin /)", "say hola");

  const r = await mostrar(player, form);
  if (!r || r.canceled) return menuPrincipal(player); // cerrar = volver

  const comando = String(r.formValues?.[0] ?? "")
    .trim()
    .replace(/^\/+/, "");

  if (comando === "") {
    player.sendMessage("§cEscribe un comando.");
    return menuPrincipal(player);
  }

  ejecutar(player, comando);
  return menuPrincipal(player);
}

async function verHistorial(player) {
  const lista = leerHistorial(player);

  const form = new ActionFormData()
    .title("Historial")
    .body(
      lista.length === 0
        ? "Aún no hay comandos en el historial."
        : "Toca un comando para ejecutarlo de nuevo."
    );

  for (const c of lista) form.button("/" + (c.length > 60 ? c.slice(0, 57) + "..." : c));
  if (lista.length > 0) form.button("Borrar historial");
  form.button("Volver");

  const r = await mostrar(player, form);
  if (!r || r.canceled) return menuPrincipal(player);

  const i = r.selection;

  if (i < lista.length) {
    ejecutar(player, lista[i]);
    return verHistorial(player);
  }

  if (lista.length > 0 && i === lista.length) {
    guardarHistorial(player, []);
    player.sendMessage("§aHistorial borrado.");
    return verHistorial(player);
  }

  return menuPrincipal(player); // Volver
}

// ===================== Registro del comando =====================
export function abrirComandos(player) {
  if (!puedeUsar(player)) {
    player.sendMessage("§cNo tienes permiso para usar el menú de comandos.");
    return;
  }
  menuPrincipal(player).catch(() => {});
}

system.beforeEvents.startup.subscribe(({ customCommandRegistry }) => {
  customCommandRegistry.registerCommand(
    {
      name: "titan:comandos",
      description: "Abre el menú para escribir comandos y ver el historial",
      permissionLevel: CommandPermissionLevel.Any,
      cheatsRequired: false, // no hace falta activar trucos
    },
    (origin) => {
      const player = origin.sourceEntity;

      if (!player || player.typeId !== "minecraft:player") {
        return {
          status: CustomCommandStatus.Failure,
          message: "Solo un jugador puede usar este comando.",
        };
      }

      if (!puedeUsar(player)) {
        return {
          status: CustomCommandStatus.Failure,
          message: "No tienes permiso para usar el menú.",
        };
      }

      system.run(() => abrirComandos(player));

      return { status: CustomCommandStatus.Success };
    }
  );
});
