import "./load-env.mjs";

import assert from "node:assert/strict";

import { ObjectiveProgressKind, PlayerStatus } from "@/generated/prisma/enums";
import { db } from "@/lib/db";
import { divisionFromRankLevel, subdivisionNumber } from "@/lib/divisions";
import {
  OBJECTIVE_DEFINITIONS,
  effectiveObjectivePoints,
  imparableDays,
  objectiveKind,
  objectiveRepeatable,
  type ObjectiveDefinition,
} from "@/lib/objectives";
import { objectiveMaxProgress } from "@/lib/objective-progress";
import {
  loadOverlayClassification,
  loadOverlayEvents,
  loadOverlayObjectEvents,
  loadOverlayObjectives,
  loadOverlayParticipants,
  overlayEventosClasificacion,
  overlayEventosPositivos,
  overlayObjetoEventos,
  overlayObjetivosConEstado,
  type OverlayClasificacion,
  type OverlayEventoObjetivo,
  type OverlayObjetoEvento,
  type OverlayObjectiveStateSource,
  type OverlayObjectAwardSource,
  type OverlayObjectThrowSource,
  type OverlayProgressEventSource,
} from "@/lib/overlay-api";
import { OBJECT_CATALOG } from "@/lib/objects";
import { resolveStandingsVersion } from "@/lib/public";
import { windowBounds } from "@/lib/ranked-match";
import { RULESET_VERSION, compareStandings, readRuleset, type ScoringRuleset } from "@/lib/scoring";
import { readMapPool } from "@/lib/settings";

/**
 * Verificación de la API del overlay contra la base de `DATABASE_URL`.
 *
 *   npm run verify:overlay-api
 *
 * **Solo lee.** Compara lo que devuelven los lectores de `src/lib/overlay-api.ts`
 * —los mismos que sirven `/api/v0`— con lo que hay en la base, para detectar que
 * el contrato publicado y los datos no se han separado: vecinos que no son los
 * inmediatos, un reparto de puntos que no suma el total, un feed que no coincide
 * con `ObjectiveProgressEvent`, un estado sin su evento, un `PERDIDO` en un logro
 * o un feed de objetos que publica lo que no le pasó al jugador.
 *
 * No sustituye a los tests: `tests/unit/lib/overlay-api.test.ts` comprueba la
 * parte pura sin base de datos, y esto comprueba lo que solo se puede saber con
 * filas de verdad.
 *
 * El origen de las URLs de icono es inventado a propósito: lo que se verifica es
 * que la URL se compone con el origen de la petición, no que el asset exista en
 * un dominio concreto.
 */

/** Origen con el que se piden los objetivos; la URL del icono debe colgar de aquí. */
const ORIGEN_VERIFICACION = "https://verify.local";
const DIRECTORIO_ICONOS = `${ORIGEN_VERIFICACION}/imagenes/civilizaciones/`;

let passed = 0;
const failures: string[] = [];

/**
 * Ejecuta una comprobación y anota el resultado.
 *
 * Una que falla no aborta las siguientes: interesa la lista entera de
 * desviaciones de una pasada, no la primera.
 */
async function check(name: string, run: () => void | Promise<void>): Promise<void> {
  try {
    await run();
    passed += 1;
    console.log(`  ok    ${name}`);
  } catch (error) {
    failures.push(name);
    console.log(`  FALLA ${name}`);
    console.log(`        ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Una fila de `PlayerScore` de la versión publicada, con lo que se compara. */
type FilaPublicada = {
  rank: number;
  total: number;
  wins: number;
  matches: number;
  streak: number | null;
  player: { id: string; profileId: number; elo: number | null; rankLevel: string | null };
};

/** Un evento del feed, con el jugador y la edición que la API filtra. */
type EventoEnBase = OverlayProgressEventSource & { playerId: string; editionFrom: Date };

/** Todo lo que se lee una vez y comparten las comprobaciones. */
type Contexto = {
  ruleset: ScoringRuleset;
  mapPoolSize: number;
  editionFrom: Date;
  activeObjectiveIds: Set<string>;
  /** Definiciones activas, por id. */
  activeDefinitions: Map<string, ObjectiveDefinition>;
  eventos: EventoEnBase[];
  eventosPorJugador: Map<string, EventoEnBase[]>;
  estadosPorJugador: Map<string, OverlayObjectiveStateSource[]>;
};

/* -------------------------------------------------------------------------- */
/* Participantes                                                               */
/* -------------------------------------------------------------------------- */

async function checkParticipantes(): Promise<number> {
  const aprobados = await db.player.count({ where: { status: PlayerStatus.APPROVED } });
  const participantes = await loadOverlayParticipants();

  assert.equal(
    participantes.length,
    aprobados,
    `la API publica ${participantes.length} participantes y hay ${aprobados} aprobados`,
  );

  const filas = await db.player.findMany({
    where: { status: PlayerStatus.APPROVED },
    select: { profileId: true, country: true, avatarUrl: true },
  });
  const porProfileId = new Map(filas.map((fila) => [String(fila.profileId), fila]));

  let anterior = 0;

  for (const participante of participantes) {
    assert.match(
      participante.id,
      /^[1-9]\d{0,9}$/,
      `el id ${participante.id} no es un profileId canónico`,
    );

    const profileId = Number(participante.id);

    assert.ok(profileId > anterior, "la lista no está ordenada por profileId");
    anterior = profileId;

    assert.ok(participante.alias.trim() !== "", `el participante ${participante.id} no tiene alias`);

    const fila = porProfileId.get(participante.id);

    assert.ok(fila !== undefined, `el participante ${participante.id} no está en la base`);
    assert.equal(
      participante.pais,
      fila.country,
      `el país de ${participante.id} no es el de la base`,
    );
    assert.equal(
      participante.avatar_url,
      fila.avatarUrl,
      `el avatar de ${participante.id} no es el de la base`,
    );
  }

  if (participantes.length > 0) {
    const primero = participantes[0];
    const uno = await loadOverlayParticipants(Number(primero.id));

    assert.equal(uno.length, 1, `el profileId ${primero.id} debería devolver una fila`);
    assert.deepEqual(uno[0], primero, "el filtro por id no devuelve la misma fila que la lista");
  }

  const maximo = await db.player.aggregate({ _max: { profileId: true } });
  const inventado = (maximo._max.profileId ?? 0) + 1;

  assert.deepEqual(
    await loadOverlayParticipants(inventado),
    [],
    `el profileId inventado ${inventado} no debería devolver filas`,
  );

  return participantes.length;
}

/* -------------------------------------------------------------------------- */
/* Objetivos                                                                   */
/* -------------------------------------------------------------------------- */

async function checkObjetivos(contexto: Contexto): Promise<number> {
  const objetivos = await loadOverlayObjectives(ORIGEN_VERIFICACION);
  const activos = [...contexto.activeDefinitions.values()];

  assert.equal(
    objetivos.length,
    activos.length,
    `la API publica ${objetivos.length} objetivos y hay ${activos.length} activos`,
  );

  const porId = new Map(objetivos.map((objetivo) => [objetivo.id, objetivo]));

  for (const id of contexto.ruleset.disabledObjectives) {
    assert.ok(!porId.has(id), `el objetivo apagado ${id} no debería publicarse`);
  }

  for (const definicion of activos) {
    const objetivo = porId.get(definicion.id);

    assert.ok(objetivo !== undefined, `falta el objetivo activo ${definicion.id}`);
    assert.equal(objetivo.nombre, definicion.label, `el nombre de ${definicion.id} no es el del catálogo`);
    assert.equal(
      objetivo.metrica,
      definicion.metric,
      `la métrica de ${definicion.id} no es la del catálogo`,
    );
    assert.equal(
      objetivo.max_progreso,
      objectiveMaxProgress(
        definicion,
        contexto.mapPoolSize,
        imparableDays(contexto.ruleset.window),
      ),
      `max_progreso de ${definicion.id} no coincide con el del catálogo, el pool y la ventana`,
    );

    // El precio efectivo resuelve las excepciones del motor: `victorias` paga
    // `pointsPerWin` e `imparable` los días de la ventana.
    const puntos = effectiveObjectivePoints(definicion, contexto.ruleset);

    assert.equal(objetivo.puntos, puntos, `los puntos de ${definicion.id} no coinciden con el ruleset`);
    assert.equal(
      objetivo.volatil,
      definicion.kind === "competition",
      `volatil de ${definicion.id} no coincide con su tipo`,
    );
    assert.equal(
      objetivo.repetible,
      objectiveRepeatable(definicion.id),
      `repetible de ${definicion.id} no coincide con el catálogo`,
    );
    assert.ok(
      objetivo.icono_url === "" || objetivo.icono_url.startsWith(DIRECTORIO_ICONOS),
      `el icono de ${definicion.id} no es una URL absoluta del origen pedido: ${objetivo.icono_url}`,
    );
  }

  return objetivos.length;
}

/* -------------------------------------------------------------------------- */
/* Clasificación                                                               */
/* -------------------------------------------------------------------------- */

/**
 * La versión de reglas publicada, resuelta como la API: la activa o, si aún no
 * tiene filas, la anterior más alta. Sin ese respaldo la comprobación pediría
 * filas de una versión que la API no está sirviendo.
 */
async function publishedRuleSetVersion(): Promise<number> {
  const activas = await db.playerScore.count({ where: { ruleSetVersion: RULESET_VERSION } });
  let anterior: number | null = null;

  if (activas === 0) {
    const maximo = await db.playerScore.aggregate({
      where: { ruleSetVersion: { lt: RULESET_VERSION } },
      _max: { ruleSetVersion: true },
    });

    anterior = maximo._max.ruleSetVersion;
  }

  return resolveStandingsVersion(RULESET_VERSION, activas, anterior).ruleSetVersion;
}

/**
 * Las filas que la API debe devolver para la fila `indice` del orden completo.
 *
 * Es la ventana del contrato: dos del lado disponible en los extremos y uno por
 * cada lado en medio.
 */
function neighborhood(filas: readonly FilaPublicada[], indice: number): FilaPublicada[] {
  const ultimo = filas.length - 1;

  if (indice === 0) {
    return filas.slice(0, 3);
  }

  if (indice === ultimo) {
    return filas.slice(Math.max(0, filas.length - 3));
  }

  return filas.slice(indice - 1, indice + 2);
}

/** La ladder que debería publicar una fila, o `null` si le falta una pieza. */
function expectedRango(fila: FilaPublicada): OverlayClasificacion["rango"] {
  const { elo, rankLevel } = fila.player;

  if (elo === null) {
    return null;
  }

  const liga = divisionFromRankLevel(rankLevel);
  const division = subdivisionNumber(rankLevel);

  if (liga === null || division === null) {
    return null;
  }

  return { puntos: elo, liga, division };
}

/**
 * Comprueba la forma de un evento publicado.
 *
 * Es la parte del contrato que no depende de la base: los valores admitidos por
 * tipo, que `ajeno` solo exista en `perdido`, que `repeticion` solo esté en los
 * repetibles y que un `perdido` sea siempre de una competición.
 */
function assertEventoValido(id: string, evento: OverlayEventoObjetivo, contexto: Contexto): void {
  assert.ok(contexto.activeObjectiveIds.has(id), `el evento del objetivo ${id} no está activo`);
  assert.ok(
    evento.tipo === "cumplido" || evento.tipo === "perdido" || evento.tipo === "progresado",
    `el evento de ${id} tiene un tipo desconocido: ${String(evento.tipo)}`,
  );

  const fecha = new Date(evento.fechahora);

  assert.ok(
    !Number.isNaN(fecha.getTime()) && fecha.toISOString() === evento.fechahora,
    `la fechahora de ${id} no es ISO 8601 con zona: ${evento.fechahora}`,
  );

  assert.ok(Number.isInteger(evento.progreso.propio), `el progreso propio de ${id} no es entero`);

  if (evento.tipo === "perdido") {
    assert.equal(
      objectiveKind(id),
      "competition",
      `el objetivo ${id} no es una competición y no puede perder`,
    );
    assert.ok(
      evento.progreso.propio >= 0,
      `el progreso propio de un perdido de ${id} no puede ser negativo`,
    );
    assert.equal(evento.repeticion, undefined, `el perdido de ${id} no puede llevar repeticion`);

    if (evento.progreso.ajeno !== undefined) {
      assert.ok(
        Number.isInteger(evento.progreso.ajeno) && evento.progreso.ajeno >= 1,
        `el progreso ajeno de ${id} debe ser un entero mayor o igual que 1`,
      );
    }

    return;
  }

  assert.ok(evento.progreso.propio >= 1, `el progreso propio de ${id} debe ser mayor o igual que 1`);
  assert.equal(evento.progreso.ajeno, undefined, `el evento ${evento.tipo} de ${id} no lleva ajeno`);

  if (evento.repeticion !== undefined) {
    assert.ok(
      objectiveRepeatable(id),
      `el objetivo ${id} no es repetible y su evento lleva repeticion`,
    );
    assert.ok(
      Number.isInteger(evento.repeticion) && evento.repeticion >= 1,
      `la repeticion de ${id} debe ser un entero mayor o igual que 1`,
    );
  }
}

/**
 * Las filas publicadas, en el orden de presentación y sin filtrar.
 *
 * Se cargan una vez por comprobación; la igualdad entre el orden por criterios y
 * el orden por `rank`/`profileId` se afirma aquí porque es la invariante de la
 * que dependen la ventana de vecinos y el feed.
 */
async function loadPublishedStandings(): Promise<FilaPublicada[]> {
  const version = await publishedRuleSetVersion();
  const filas = await db.playerScore.findMany({
    where: { ruleSetVersion: version, player: { status: PlayerStatus.APPROVED } },
    select: {
      rank: true,
      total: true,
      wins: true,
      matches: true,
      streak: true,
      player: { select: { id: true, profileId: true, elo: true, rankLevel: true } },
    },
  });

  const orden = [...filas].sort((a, b) =>
    compareStandings(
      { total: a.total, wins: a.wins, matches: a.matches, profileId: a.player.profileId },
      { total: b.total, wins: b.wins, matches: b.matches, profileId: b.player.profileId },
    ),
  );
  const porRank = [...filas].sort(
    (a, b) => a.rank - b.rank || a.player.profileId - b.player.profileId,
  );

  assert.deepEqual(
    orden.map((fila) => fila.player.profileId),
    porRank.map((fila) => fila.player.profileId),
    "el orden por criterios y el orden por rank/profileId no coinciden",
  );

  return orden;
}

async function checkClasificacion(contexto: Contexto): Promise<number> {
  const orden = await loadPublishedStandings();
  for (let indice = 0; indice < orden.length; indice += 1) {
    const fila = orden[indice];
    const esperados = neighborhood(orden, indice).map((vecino) =>
      String(vecino.player.profileId),
    );
    const respuesta = await loadOverlayClassification(fila.player.profileId, null);

    assert.ok(
      respuesta !== null,
      `la clasificación de ${fila.player.profileId} devuelve null y tiene fila publicada`,
    );
    assert.deepEqual(
      respuesta.map((publicada) => publicada.id),
      esperados,
      `los vecinos de ${fila.player.profileId} no son los inmediatos del orden publicado`,
    );

    const solicitado = respuesta.find((publicada) => publicada.id === String(fila.player.profileId));

    assert.ok(solicitado !== undefined, `la respuesta de ${fila.player.profileId} no incluye al solicitado`);
    assert.equal(solicitado.posicion, fila.rank, `la posición de ${fila.player.profileId} no es su rank`);
    assert.equal(solicitado.partidas, fila.matches, `las partidas de ${fila.player.profileId} no cuadran`);
    assert.equal(solicitado.victorias, fila.wins, `las victorias de ${fila.player.profileId} no cuadran`);
    assert.equal(
      solicitado.derrotas,
      fila.matches - fila.wins,
      `las derrotas de ${fila.player.profileId} no son partidas menos victorias`,
    );
    assert.equal(solicitado.racha, fila.streak, `la racha de ${fila.player.profileId} no es la del torneo`);
    assert.equal(
      solicitado.puntos.volatiles + solicitado.puntos.permanentes,
      fila.total,
      `el reparto de puntos de ${fila.player.profileId} no suma su total`,
    );
    assert.deepEqual(
      solicitado.rango,
      expectedRango(fila),
      `el rango de ${fila.player.profileId} no coincide con su ELO y su división`,
    );

    for (const publicada of respuesta) {
      if (publicada.id === solicitado.id) {
        continue;
      }

      assert.deepEqual(
        publicada.eventos_objetivos,
        {},
        `el vecino ${publicada.id} de ${fila.player.profileId} lleva eventos y debería llevar un mapa vacío`,
      );
    }

    const eventos = contexto.eventosPorJugador.get(fila.player.id) ?? [];
    const estados = contexto.estadosPorJugador.get(fila.player.id) ?? [];
    const esperado = overlayEventosClasificacion(
      eventos,
      contexto.activeObjectiveIds,
      estados,
      null,
    );

    assert.deepEqual(
      solicitado.eventos_objetivos,
      esperado,
      `el feed de ${fila.player.profileId} no coincide con la foto actual de la edición`,
    );

    for (const [id, evento] of Object.entries(solicitado.eventos_objetivos)) {
      assertEventoValido(id, evento, contexto);
    }
  }

  await checkDesde(contexto, orden);

  return orden.length;
}

/**
 * Comprueba que `desde` no recorta con los dos primeros jugadores que tengan feed.
 *
 * El instante elegido es el del último evento del jugador: aunque `desde` sea
 * posterior a eventos antiguos, la respuesta tiene que ser la foto actual completa,
 * igual que sin `desde`, para que el overlay pueda retirar objetivos reseteados.
 */
async function checkDesde(contexto: Contexto, orden: readonly FilaPublicada[]): Promise<void> {
  const conEventos = orden
    .map((fila) => ({ fila, eventos: contexto.eventosPorJugador.get(fila.player.id) ?? [] }))
    .filter(({ eventos }) => eventos.length > 0)
    .slice(0, 2);

  for (const { fila, eventos } of conEventos) {
    const desde = eventos.reduce(
      (maximo, evento) => (evento.at.getTime() > maximo.getTime() ? evento.at : maximo),
      eventos[0].at,
    );
    const respuesta = await loadOverlayClassification(fila.player.profileId, desde);

    assert.ok(respuesta !== null, `la clasificación de ${fila.player.profileId} con desde devuelve null`);

    const solicitado = respuesta.find((publicada) => publicada.id === String(fila.player.profileId));

    assert.ok(solicitado !== undefined, `la respuesta con desde de ${fila.player.profileId} no lo incluye`);

    const estados = contexto.estadosPorJugador.get(fila.player.id) ?? [];
    const esperado = overlayEventosClasificacion(
      eventos,
      contexto.activeObjectiveIds,
      estados,
      desde,
    );

    assert.deepEqual(
      solicitado.eventos_objetivos,
      esperado,
      `la foto con desde de ${fila.player.profileId} no es la foto actual completa`,
    );
  }
}

/* -------------------------------------------------------------------------- */
/* Feed de eventos                                                             */
/* -------------------------------------------------------------------------- */

/**
 * El feed de `/eventos`: últimos positivos, de más reciente a más antiguo.
 *
 * Se comprueba contra los eventos cargados de la edición, con el mismo filtro
 * que aplica el lector —solo activos y solo `CUMPLIDO`/`PROGRESADO`— y con el
 * mismo orden y tope. Además se verifica el límite y el 404 de un id inventado.
 */
async function checkEventos(contexto: Contexto, orden: readonly FilaPublicada[]): Promise<number> {
  let comprobados = 0;
  let conEventos: FilaPublicada | null = null;

  for (const fila of orden) {
    const eventos = contexto.eventosPorJugador.get(fila.player.id) ?? [];
    const estados = contexto.estadosPorJugador.get(fila.player.id) ?? [];
    const vigentes = overlayObjetivosConEstado(contexto.activeObjectiveIds, estados);
    const positivos = overlayEventosPositivos(eventos, vigentes, 20);

    const respuesta = await loadOverlayEvents(fila.player.profileId, 3);

    assert.ok(
      respuesta !== null,
      `el feed de ${fila.player.profileId} devuelve null y el participante está aprobado`,
    );
    assert.deepEqual(
      respuesta,
      positivos.slice(0, 3),
      `el feed de ${fila.player.profileId} no coincide con sus últimos positivos vigentes de la edición`,
    );

    for (const evento of respuesta) {
      assert.ok(
        contexto.activeObjectiveIds.has(evento.objetivo_id),
        `el feed de ${fila.player.profileId} publica un objetivo apagado: ${evento.objetivo_id}`,
      );
      assert.ok(
        vigentes.has(evento.objetivo_id),
        `el feed de ${fila.player.profileId} publica un objetivo sin estado actual: ${evento.objetivo_id}`,
      );
      assert.ok(
        evento.tipo === "cumplido" || evento.tipo === "progresado",
        `el feed de ${fila.player.profileId} publica un ${evento.tipo}`,
      );
    }

    if (conEventos === null && positivos.length >= 2) {
      conEventos = fila;
    }

    comprobados += 1;
  }

  if (conEventos !== null) {
    const eventos = contexto.eventosPorJugador.get(conEventos.player.id) ?? [];
    const estados = contexto.estadosPorJugador.get(conEventos.player.id) ?? [];
    const vigentes = overlayObjetivosConEstado(contexto.activeObjectiveIds, estados);
    const todos = overlayEventosPositivos(eventos, vigentes, 20);

    assert.deepEqual(
      await loadOverlayEvents(conEventos.player.profileId, 1),
      todos.slice(0, 1),
      `el límite 1 de ${conEventos.player.profileId} no devuelve solo el evento más reciente`,
    );
    assert.deepEqual(
      await loadOverlayEvents(conEventos.player.profileId, 20),
      todos.slice(0, 20),
      `el límite 20 de ${conEventos.player.profileId} no devuelve el feed esperado`,
    );
  }

  const maximo = await db.player.aggregate({ _max: { profileId: true } });
  const inventado = (maximo._max.profileId ?? 0) + 1;

  assert.equal(
    await loadOverlayEvents(inventado, 3),
    null,
    `el profileId inventado ${inventado} debería devolver null en el feed`,
  );

  return comprobados;
}

/* -------------------------------------------------------------------------- */
/* Estado y eventos de progreso                                                */
/* -------------------------------------------------------------------------- */

/**
 * Comprueba las dos tablas del progreso, que son las que alimentan el feed.
 *
 * El estado es la memoria del motor y el evento es lo publicado: cada estado tiene
 * que tener su feed y el último evento no puede quedarse por detrás de él. La
 * igualdad exacta no siempre se da, porque una bajada de progreso reescribe el
 * estado sin dejar evento; el techo sí es una invariante.
 */
async function checkProgreso(contexto: Contexto): Promise<{ eventos: number; estados: number }> {
  const estados = await db.objectiveProgressState.findMany({
    where: { editionFrom: contexto.editionFrom },
    select: { playerId: true, objectiveId: true, value: true, repetition: true },
  });

  const ultimoPorClave = new Map<string, EventoEnBase>();

  for (const evento of contexto.eventos) {
    const clave = `${evento.playerId}\u0000${evento.objectiveId}`;
    const anterior = ultimoPorClave.get(clave);

    if (anterior === undefined || evento.at.getTime() >= anterior.at.getTime()) {
      ultimoPorClave.set(clave, evento);
    }
  }

  for (const estado of estados) {
    const clave = `${estado.playerId}\u0000${estado.objectiveId}`;
    const ultimo = ultimoPorClave.get(clave);

    assert.ok(
      ultimo !== undefined,
      `el estado de ${estado.playerId} en ${estado.objectiveId} no tiene ningún evento`,
    );

    // El feed solo publica subidas: una bajada —una partida revertida, un objetivo
    // que deja de contar— reescribe el estado sin dejar evento (`diffObjectiveProgress`
    // no anota pérdidas de progreso). Por eso el último evento es el **techo** del
    // estado y no siempre su valor exacto; lo que no puede pasar es que el estado vaya
    // por delante de su feed, que sería un evento perdido.
    assert.ok(
      ultimo.ownValue >= estado.value,
      `el último evento de ${estado.playerId} en ${estado.objectiveId} se queda por detrás del estado (${ultimo.ownValue} < ${estado.value})`,
    );
    assert.ok(
      (ultimo.repetition ?? 0) >= (estado.repetition ?? 0),
      `el último evento de ${estado.playerId} en ${estado.objectiveId} se queda por detrás de la repetición del estado`,
    );

    const definicion = contexto.activeDefinitions.get(estado.objectiveId);

    assert.ok(
      definicion !== undefined,
      `el estado de ${estado.playerId} apunta a un objetivo que no está en el catálogo activo: ${estado.objectiveId}`,
    );

    const maximo = objectiveMaxProgress(
      definicion,
      contexto.mapPoolSize,
      imparableDays(contexto.ruleset.window),
    );

    if (maximo !== null) {
      assert.ok(
        estado.value <= maximo,
        `el estado de ${estado.playerId} en ${estado.objectiveId} supera su tope (${estado.value} > ${maximo})`,
      );
    }
  }

  for (const evento of contexto.eventos) {
    assert.equal(
      evento.editionFrom.getTime(),
      contexto.editionFrom.getTime(),
      `el evento de ${evento.playerId} en ${evento.objectiveId} no es de la edición activa`,
    );
    assert.ok(
      evento.ownValue >= 0,
      `el evento de ${evento.playerId} en ${evento.objectiveId} tiene un progreso negativo`,
    );

    if (evento.kind === ObjectiveProgressKind.PERDIDO) {
      assert.equal(
        objectiveKind(evento.objectiveId),
        "competition",
        `el evento PERDIDO de ${evento.objectiveId} no es de una competición`,
      );
      assert.equal(
        evento.repetition,
        null,
        `el evento PERDIDO de ${evento.objectiveId} lleva repetición`,
      );
    }

    if (evento.repetition !== null) {
      assert.ok(
        objectiveRepeatable(evento.objectiveId),
        `el evento de ${evento.objectiveId} lleva repetición y el objetivo no es repetible`,
      );
    }
  }

  return { eventos: contexto.eventos.length, estados: estados.length };
}

/* -------------------------------------------------------------------------- */
/* Feed de objetos                                                             */
/* -------------------------------------------------------------------------- */

/** Un premio de la edición, con el jugador que lo ganó. */
type PremioEnBase = OverlayObjectAwardSource & { winnerId: string };

/** Un lanzamiento de la edición, tal y como lo lee el feed. */
type LanzamientoEnBase = OverlayObjectThrowSource;

/** Un jugador de la base, con lo que necesitan el feed y sus contrarios. */
type JugadorEnBase = {
  id: string;
  profileId: number;
  status: PlayerStatus;
  name: string;
  country: string | null;
};

/** Lo que publica el feed de objetos de un jugador, agrupado por origen. */
type ObjetosPorJugador = {
  premios: PremioEnBase[];
  lanzamientos: LanzamientoEnBase[];
};

/** Un grupo vacío del mapa de objetos por jugador. */
function emptyObjetosPorJugador(): ObjetosPorJugador {
  return { premios: [], lanzamientos: [] };
}

/**
 * Comprueba la forma de un evento de objetos publicado.
 *
 * Es lo que el contrato promete y no depende de la base: el prefijo del id, el
 * tipo, la fecha ISO, el objeto resuelto contra el catálogo y la desventaja. Los
 * eventos de lanzamiento se cruzan además con su fila para verificar que el tipo
 * corresponde a la dirección y a la devolución, que un lanzamiento devuelto al
 * objetivo no se publica como recibido y que el contrario es el de la base.
 */
function assertEventoObjetoValido(
  jugador: JugadorEnBase,
  evento: OverlayObjetoEvento,
  lanzamientos: readonly LanzamientoEnBase[],
  jugadores: ReadonlyMap<string, JugadorEnBase>,
): void {
  assert.match(
    evento.id,
    /^(?:award|throw):[A-Za-z0-9]+$/,
    `el id del evento de objeto no lleva prefijo de origen: ${evento.id}`,
  );
  assert.ok(
    evento.tipo === "recibido" || evento.tipo === "lanzado" || evento.tipo === "devuelto",
    `el evento ${evento.id} tiene un tipo desconocido: ${String(evento.tipo)}`,
  );
  assert.deepEqual(
    Object.keys(evento).sort(),
    ["contrario", "desventaja", "fechahora", "id", "objeto", "tipo"],
    `el evento ${evento.id} publica campos que no son del contrato`,
  );

  const fecha = new Date(evento.fechahora);

  assert.ok(
    !Number.isNaN(fecha.getTime()) && fecha.toISOString() === evento.fechahora,
    `la fechahora de ${evento.id} no es ISO 8601 con zona: ${evento.fechahora}`,
  );

  const definicion = Object.values(OBJECT_CATALOG).find(
    (candidato) => candidato.name === evento.objeto.nombre,
  );

  assert.ok(
    definicion !== undefined,
    `el objeto de ${evento.id} no está en el catálogo: ${evento.objeto.nombre}`,
  );
  assert.equal(
    evento.objeto.id,
    definicion.kind.toLowerCase(),
    `el id del objeto de ${evento.id} no es el enum en minúsculas`,
  );

  const textos = definicion.penalties.map((penalty) => penalty.text);

  assert.ok(
    evento.desventaja === "" || textos.includes(evento.desventaja),
    `la desventaja de ${evento.id} no es del catálogo: ${evento.desventaja}`,
  );

  if (!evento.id.startsWith("throw:")) {
    assert.equal(evento.tipo, "recibido", `el premio ${evento.id} no se publica como recibido`);
    assert.equal(evento.contrario, null, `el premio ${evento.id} no puede tener contrario`);

    return;
  }

  const fila = lanzamientos.find((item) => item.id === evento.id.slice("throw:".length));

  assert.ok(fila !== undefined, `el lanzamiento ${evento.id} no está en la base`);

  let otroId: string;

  if (fila.fromId === jugador.id) {
    assert.equal(
      evento.tipo,
      fila.returned ? "devuelto" : "lanzado",
      `el lanzamiento ${evento.id} no publica el tipo que le toca`,
    );
    otroId = fila.toId;
  } else {
    assert.equal(fila.toId, jugador.id, `el lanzamiento ${evento.id} no es de ${jugador.id}`);
    assert.equal(
      fila.returned,
      false,
      `el lanzamiento devuelto ${evento.id} no debería publicarse al objetivo`,
    );
    assert.equal(evento.tipo, "recibido", `el lanzamiento ${evento.id} no se publica como recibido`);
    otroId = fila.fromId;
  }

  const otro = jugadores.get(otroId);

  if (otro === undefined) {
    // Los ids de `ObjectThrow` son cadenas sueltas: la fila del jugador puede no
    // existir y el contrato publica `null` en vez de inventarse el alias.
    assert.equal(
      evento.contrario,
      null,
      `el contrario de ${evento.id} debería ser null: su fila no existe`,
    );

    return;
  }

  assert.deepEqual(
    evento.contrario,
    { alias: otro.name, pais: otro.country },
    `el contrario de ${evento.id} no es el de la base`,
  );
}

/**
 * El feed de `/objetos`: los premios y lanzamientos de la edición, por jugador.
 *
 * Se compara lo que devuelve `loadOverlayObjectEvents()` con lo que sale de la
 * base pasando por el mismo mapeador puro que usa la ruta, que es lo que
 * comprueba el filtro de la edición, el orden y el recorte a los últimos eventos.
 * Además se verifica la forma de cada evento contra su fila y el límite 1.
 *
 * Los jugadores con objetos que no están aprobados no se publican: el feed
 * devuelve `null`, igual que un id que no existe.
 */
async function checkObjetos(contexto: Contexto): Promise<number> {
  const [premios, lanzamientos] = await Promise.all([
    db.objectAward.findMany({
      where: { createdAt: { gte: contexto.editionFrom } },
      select: { id: true, winnerId: true, kind: true, penaltyId: true, createdAt: true },
    }),
    db.objectThrow.findMany({
      where: { at: { gte: contexto.editionFrom } },
      select: {
        id: true,
        fromId: true,
        toId: true,
        at: true,
        returned: true,
        award: { select: { kind: true, penaltyId: true } },
      },
    }),
  ]);

  const porJugador = new Map<string, ObjetosPorJugador>();
  const grupo = (playerId: string): ObjetosPorJugador => {
    const actual = porJugador.get(playerId);

    if (actual !== undefined) {
      return actual;
    }

    const nuevo = emptyObjetosPorJugador();

    porJugador.set(playerId, nuevo);

    return nuevo;
  };

  for (const premio of premios) {
    grupo(premio.winnerId).premios.push(premio);
  }

  for (const lanzamiento of lanzamientos) {
    grupo(lanzamiento.fromId).lanzamientos.push(lanzamiento);

    if (lanzamiento.toId !== lanzamiento.fromId) {
      grupo(lanzamiento.toId).lanzamientos.push(lanzamiento);
    }
  }

  const jugadores =
    porJugador.size === 0
      ? []
      : await db.player.findMany({
          where: { id: { in: [...porJugador.keys()] } },
          select: { id: true, profileId: true, status: true, name: true, country: true },
        });

  const jugadoresById = new Map(jugadores.map((fila) => [fila.id, fila]));
  const contrarios = new Map(
    jugadores.map((fila) => [fila.id, { id: fila.id, name: fila.name, country: fila.country }]),
  );

  let comprobados = 0;
  let limites = 0;

  for (const [playerId, objetos] of porJugador) {
    const jugador = jugadoresById.get(playerId);

    assert.ok(jugador !== undefined, `el jugador ${playerId} de los objetos no está en Player`);

    if (jugador.status !== PlayerStatus.APPROVED) {
      assert.equal(
        await loadOverlayObjectEvents(jugador.profileId, 20),
        null,
        `el feed de objetos de ${jugador.profileId} debería ser null: no está aprobado`,
      );

      continue;
    }

    const esperado = overlayObjetoEventos(
      jugador.id,
      objetos.premios,
      objetos.lanzamientos,
      contrarios,
    ).slice(-20);
    const respuesta = await loadOverlayObjectEvents(jugador.profileId, 20);

    assert.ok(
      respuesta !== null,
      `el feed de objetos de ${jugador.profileId} devuelve null y está aprobado`,
    );
    assert.ok(respuesta.length <= 20, `el feed de objetos de ${jugador.profileId} pasa de 20 eventos`);
    assert.deepEqual(
      respuesta,
      esperado,
      `el feed de objetos de ${jugador.profileId} no coincide con los premios y lanzamientos de la base`,
    );

    for (let indice = 0; indice < respuesta.length; indice += 1) {
      assertEventoObjetoValido(jugador, respuesta[indice], objetos.lanzamientos, jugadoresById);

      if (indice === 0) {
        continue;
      }

      const anterior = respuesta[indice - 1];
      const actual = respuesta[indice];
      const diferencia = Date.parse(actual.fechahora) - Date.parse(anterior.fechahora);

      assert.ok(
        diferencia > 0 || (diferencia === 0 && anterior.id < actual.id),
        `el feed de objetos de ${jugador.profileId} no va en orden ascendente`,
      );
    }

    if (esperado.length >= 2 && limites < 2) {
      assert.deepEqual(
        await loadOverlayObjectEvents(jugador.profileId, 1),
        esperado.slice(-1),
        `el límite 1 de ${jugador.profileId} no devuelve solo su último evento de objetos`,
      );
      limites += 1;
    }

    comprobados += 1;
  }

  const maximo = await db.player.aggregate({ _max: { profileId: true } });
  const inventado = (maximo._max.profileId ?? 0) + 1;

  assert.equal(
    await loadOverlayObjectEvents(inventado, 10),
    null,
    `el profileId inventado ${inventado} debería devolver null en el feed de objetos`,
  );

  return comprobados;
}

/* -------------------------------------------------------------------------- */
/* Contexto y arranque                                                         */
/* -------------------------------------------------------------------------- */

async function loadContexto(): Promise<Contexto> {
  const [ruleset, mapPool] = await Promise.all([readRuleset(), readMapPool()]);
  const editionFrom = windowBounds(ruleset.window).from;
  const activeDefinitions = new Map(
    OBJECTIVE_DEFINITIONS.filter(
      (definicion) => !ruleset.disabledObjectives.includes(definicion.id),
    ).map((definicion) => [definicion.id, definicion]),
  );

  const eventos = await db.objectiveProgressEvent.findMany({
    where: { editionFrom },
    select: {
      playerId: true,
      editionFrom: true,
      objectiveId: true,
      kind: true,
      at: true,
      ownValue: true,
      otherValue: true,
      repetition: true,
    },
    orderBy: [{ at: "asc" }, { objectiveId: "asc" }],
  });

  const eventosPorJugador = new Map<string, EventoEnBase[]>();

  for (const evento of eventos) {
    const grupo = eventosPorJugador.get(evento.playerId);

    if (grupo === undefined) {
      eventosPorJugador.set(evento.playerId, [evento]);
    } else {
      grupo.push(evento);
    }
  }

  const estados = await db.objectiveProgressState.findMany({
    where: { editionFrom },
    select: {
      playerId: true,
      objectiveId: true,
      value: true,
      completed: true,
      repetition: true,
      updatedAt: true,
    },
  });

  const estadosPorJugador = new Map<string, OverlayObjectiveStateSource[]>();

  for (const state of estados) {
    const grupo = estadosPorJugador.get(state.playerId);

    if (grupo === undefined) {
      estadosPorJugador.set(state.playerId, [state]);
    } else {
      grupo.push(state);
    }
  }

  return {
    ruleset,
    mapPoolSize: mapPool.length,
    editionFrom,
    activeObjectiveIds: new Set(activeDefinitions.keys()),
    activeDefinitions,
    eventos,
    eventosPorJugador,
    estadosPorJugador,
  };
}

async function main(): Promise<void> {
  if (process.env.DATABASE_URL === undefined || process.env.DATABASE_URL.trim() === "") {
    console.error(
      "Falta DATABASE_URL: esta comprobación lee la base de datos. Rellena .env.local con la cadena del proyecto de desarrollo.",
    );
    process.exitCode = 1;
    return;
  }

  console.log("API del overlay: comprobación contra la base de datos (solo lectura)");
  console.log("");

  const contexto = await loadContexto();

  console.log(`Edición: desde ${contexto.editionFrom.toISOString()}`);
  console.log(`Objetivos activos: ${contexto.activeDefinitions.size}`);
  console.log("");

  let participantes = 0;
  let objetivos = 0;
  let clasificaciones = 0;
  let feeds = 0;
  let feedsObjetos = 0;

  await check("participantes", async () => {
    participantes = await checkParticipantes();
  });
  await check("objetivos", async () => {
    objetivos = await checkObjetivos(contexto);
  });
  await check("clasificación de los aprobados", async () => {
    clasificaciones = await checkClasificacion(contexto);
  });
  await check("feed de eventos", async () => {
    const orden = await loadPublishedStandings();

    feeds = await checkEventos(contexto, orden);
  });

  await check("feed de objetos", async () => {
    feedsObjetos = await checkObjetos(contexto);
  });

  let progreso = { eventos: contexto.eventos.length, estados: 0 };

  await check("estado y eventos de progreso", async () => {
    progreso = await checkProgreso(contexto);
  });

  console.log("");
  console.log("--- Resumen ---");
  console.log(`Participantes aprobados: ${participantes}`);
  console.log(`Objetivos activos: ${objetivos}`);
  console.log(`Clasificaciones comprobadas: ${clasificaciones}`);
  console.log(`Feeds de eventos comprobados: ${feeds}`);
  console.log(`Feeds de objetos comprobados: ${feedsObjetos}`);
  console.log(`Eventos de la edición: ${progreso.eventos}`);
  console.log(`Estados de la edición: ${progreso.estados}`);
  console.log("");
  console.log(`${passed} comprobaciones correctas, ${failures.length} con errores.`);

  if (failures.length > 0) {
    process.exitCode = 1;
  }
}

void main();
