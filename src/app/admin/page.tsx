import type { Metadata } from "next";
import { ParticipantsBrowser } from "@/app/admin/participants-browser";
import { PlayerForm } from "@/app/admin/player-form";
import { PlayerStatusActions } from "@/app/admin/player-status-actions";
import { VerificationBadge } from "@/app/admin/participant-verification";
import { SyncNowButton } from "@/app/admin/sync-now-button";
import { AdminPageHeader } from "@/components/admin/page-header";
import { Callout } from "@/components/admin/callout";
import { SectionCard } from "@/components/admin/section";
import { ActionFeedbackProvider } from "@/components/action-feedback";
import { EmptyState } from "@/components/empty-state";
import { getAdminParticipants, getSyncHealth, type AdminParticipant } from "@/lib/admin";
import { getAdminAccess, requireAdmin } from "@/lib/auth";
import { DEFAULT_COUNTRIES, readCountries } from "@/lib/countries";
import { db } from "@/lib/db";
import { readEditionConfig } from "@/lib/edition";
import { hasDeclaredStreamChannel } from "@/lib/stream-requirement";
import { missingDiscordVerificationEnv } from "@/lib/discord/env";
import { DEFAULT_REGISTRATION_OPEN } from "@/lib/registration-open";
import { RULESET_VERSION } from "@/lib/scoring";
import { resolveTwitchChannel } from "@/lib/stream-channels";
import { readRegistrationOpen } from "@/lib/settings";

export const metadata: Metadata = {
  title: { absolute: "Participantes · Admin" },
};

/**
 * Detalle del historial de los participantes, debajo del "headline".
 *
 * El "headline" solo nombra la pasada cuando truncó; esta línea está siempre que
 * hay rastro, con el contador vivo de participantes pendientes y el veredicto de
 * "backfillStalled". Sin rastro no se pinta: el contador sale de la base y no de
 * la pasada, así que "completo" o "la carga lleva un tiempo sin avanzar"
 * afirmarían un estado que nadie ha medido.
 */
function backfillDetail(pending: number, stalled: boolean | null): string {
  if (stalled === null) {
    return "Historial de los participantes: no se puede medir porque la última sincronización es antigua.";
  }

  if (pending === 0) {
    return "Historial de los participantes: completo.";
  }

  const pendientes = pending === 1 ? "1 pendiente" : `${pending} pendientes`;

  if (stalled) {
    const revision =
      pending === 1
        ? "Comprueba que su perfil de AoE4World tenga el historial público y que la sincronización no tenga errores."
        : "Comprueba que sus perfiles de AoE4World tengan el historial público y que la sincronización no tenga errores.";

    return `Historial de los participantes: ${pendientes} y la carga lleva un tiempo sin avanzar. ${revision}`;
  }

  const continuacion = pending === 1 ? "él" : "ellos";

  return `Historial de los participantes: ${pendientes}. La próxima sincronización seguirá con ${continuacion}.`;
}

/**
 * Canal de Twitch de una fila de la cola de pendientes, con su origen.
 *
 * Se resuelve igual que en el listado y que en la portada: el declarado manda y,
 * si no hay, vale el que publica AoE4World. Omitirlo dejaba sin dato a quien solo
 * tiene el segundo, que es justo a quien la portada ya le enlaza.
 */
function twitchDetail(player: AdminParticipant): string | null {
  const twitch = resolveTwitchChannel(player.twitchChannel, player.twitchUrl);

  if (twitch === null) {
    return null;
  }

  return twitch.source === "aoe4world"
    ? ` · Twitch vía AoE4World (${twitch.channel})`
    : ` · Twitch ${twitch.channel}`;
}

/**
 * Pestaña de participantes: resumen, cola de aprobación, estado del sincronizador,
 * alta y listado.
 *
 * Los contadores de jugadores salen de consultas directas a la base y no del DAL
 * porque son agregados que getAdminParticipants() no publica. El de partidas
 * tampoco sale del DAL: es la suma de PlayerScore de la versión activa del
 * ruleset, la misma que la columna "Partidas" de la tabla y que la clasificación
 * pública. El listado, en cambio, sí pasa por el DAL.
 */
export default async function AdminPage() {
  await requireAdmin();

  // El acceso ya está resuelto y memoizado por requireAdmin(); se lee para
  // ofrecer la reversión de una expulsión solo a quien puede crearla.
  const access = await getAdminAccess();

  const [totalPlayers, approvedPlayers, pendingPlayers, scoreTotals, syncHealth] =
    await Promise.all([
      db.player.count(),
      db.player.count({ where: { status: "APPROVED" } }),
      db.player.count({ where: { status: "PENDING" } }),
      // Las partidas del torneo no son las filas de Match: ahí entra todo lo que
      // importa el sincronizador y lo previo a la inscripción de cada jugador. La
      // cifra que vale es la que ya suma el motor de puntos por participante
      // aprobado, así que se agrega PlayerScore de la versión activa.
      db.playerScore.aggregate({
        where: { ruleSetVersion: RULESET_VERSION },
        _sum: { matches: true },
      }),
      getSyncHealth(),
    ]);

  // _sum llega null cuando no hay ninguna fila de la versión activa: el resumen
  // enseña 0, no un hueco.
  const totalMatches = scoreTotals._sum.matches ?? 0;

  const participantsRead = await getAdminParticipants();
  const participants = participantsRead.status === "ok" ? participantsRead.data : [];
  const pending = participants.filter((player) => player.status === "PENDING");

  // La lista de países, el estado del plazo y la configuración de la edición se
  // leen de Setting, y las tres lecturas degradan a su valor de respaldo en vez de
  // tumbar el panel: la lista, a la de por defecto; el plazo, a cerrado; la edición,
  // a "retransmisión opcional". El servidor vuelve a comprobar las tres al guardar,
  // así que una lectura degradada aquí no abre ni exige nada de más.
  const [countries, registrationOpen, edition] = await Promise.all([
    readCountries().catch(() => [...DEFAULT_COUNTRIES]),
    readRegistrationOpen().catch(() => DEFAULT_REGISTRATION_OPEN),
    readEditionConfig().catch(() => null),
  ]);

  const streamingRequired = edition?.streamingRequired ?? false;

  // La verificación del alta por privado se apaga sola si falta cualquiera de sus
  // cuatro credenciales, y sin aviso eso solo se nota por lo que no pasa: el alta
  // queda aprobada y la persona no recibe nada. Se lee una vez y alimenta las dos
  // caras del mismo hecho: el aviso de arriba y la pista del campo de estado.
  const missingVerificationEnv = missingDiscordVerificationEnv();
  const discordVerificationEnabled = missingVerificationEnv.length === 0;

  // syncHealth es un PublicRead: status distingue "no se ha podido leer" de
  // "leído", y data.degraded/data.stale son el estado del sincronizador.
  const syncState = syncHealth.status === "ok" ? syncHealth.data : null;
  const syncAlarm = syncState !== null && (syncState.degraded || syncState.stale);

  // El resumen se lee como una banda de cifras, no como cuatro tarjetas iguales:
  // la única cifra que se destaca es la de pendientes, que es la que pide actuar.
  const stats = [
    { label: "Jugadores", value: totalPlayers, highlight: false },
    { label: "Aprobados", value: approvedPlayers, highlight: false },
    { label: "Pendientes", value: pendingPlayers, highlight: pendingPlayers > 0 },
    { label: "Partidas", value: totalMatches, highlight: false },
  ];

  return (
    <div className="flex flex-col gap-6">
      <AdminPageHeader
        title="Participantes"
        description="Altas y aprobaciones del torneo: solo los aprobados entran en la clasificación. Un inactivo no participa en esta edición hasta que se reinscribe."
      />

      {/* El aviso va entre el titular y la banda de cifras, porque es lo primero
          que hay que leer antes de dar un alta. Es un estado persistente, no un
          suceso: no lleva role ni se anuncia solo. Se dice la consecuencia
          concreta —aprobar aprueba— porque el fallo real no es que falte una
          variable, es que el alta se da por buena sin que nadie lo sepa. */}
      {discordVerificationEnabled ? null : (
        <Callout tone="warning" title="Verificación del alta por privado desactivada">
          <p className="max-w-[70ch]">
            Mientras falte, dar de alta como «Aprobado» aprueba directamente: no se pide
            confirmación a la persona ni se envía el privado de Discord.
          </p>
          <p className="mt-2 text-xs">
            {missingVerificationEnv.length === 1
              ? "Falta esta variable:"
              : "Faltan estas variables:"}{" "}
            {missingVerificationEnv.map((name) => (
              <code
                key={name}
                className="mr-1.5 inline-block rounded-sm border border-line bg-background px-1.5 py-0.5 font-mono text-xs text-foreground"
              >
                {name}
              </code>
            ))}
          </p>
          <p className="mt-1 text-xs">
            Se configuran en las variables del despliegue; al ponerlas, este aviso
            desaparece.
          </p>
        </Callout>
      )}

      {/* Resumen y sincronización comparten una sola banda cerrada por filetes:
          son dos lecturas del mismo estado —cuántos jugadores hay y cómo va la
          última pasada—, así que no necesitan dos cajas. A partir de lg se
          separan en dos columnas con un filete vertical; por debajo se apilan. */}
      <section aria-label="Resumen y sincronización" className="border-y border-line">
        <div className="flex flex-col divide-y divide-line lg:grid lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:divide-x lg:divide-y-0">
          <div className="py-3 lg:pr-6">
            <dl className="flex flex-wrap items-baseline gap-x-8 gap-y-3">
              {stats.map((stat) => (
                <div key={stat.label} className="flex flex-col gap-0.5">
                  <dt className="text-xs text-muted">{stat.label}</dt>
                  <dd
                    className={`text-xl font-[650] tabular-nums ${
                      stat.highlight ? "text-accent" : "text-foreground"
                    }`}
                  >
                    {stat.value.toLocaleString("es-ES")}
                  </dd>
                </div>
              ))}
            </dl>
          </div>

          <div className="py-3 lg:pl-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
              <div className="min-w-0 flex-1">
                <h2
                  className={`text-xs font-medium ${syncAlarm ? "text-loss" : "text-muted"}`}
                >
                  Sincronización
                </h2>
                <p
                  className={`mt-1 text-sm leading-relaxed ${
                    syncAlarm ? "text-loss" : "text-foreground"
                  }`}
                >
                  {syncState !== null
                    ? syncState.headline
                    : "No se ha podido leer el estado del sincronizador."}
                </p>
                {syncState?.lastRun ? (
                  <p
                    className={`mt-1 text-xs ${
                      syncState.backfillStalled === true ? "text-loss" : "text-muted"
                    }`}
                  >
                    {backfillDetail(syncState.backfillPending, syncState.backfillStalled)}
                  </p>
                ) : null}
              </div>

              <div className="self-start sm:shrink-0">
                <SyncNowButton />
              </div>
            </div>

            {/* Los lotes van por encima de los fallos por jugador porque un solo
                lote caído explica hasta 50 de esos fallos: leerlos al revés haría
                buscar la causa jugador a jugador. El aviso de la API cierra la
                banda como nota al pie, que es lo que es: contexto de AoE4World. */}
            {syncState?.gamesBatchErrors.length ? (
              <ul
                aria-label="Errores de lote del masivo"
                className="mt-3 flex flex-col gap-1 border-t border-line pt-3 text-xs text-muted"
              >
                {syncState.gamesBatchErrors.map((lote) => (
                  <li key={lote.batch} className="break-words">
                    <span className="text-foreground">Lote {lote.batch}</span> (ids{" "}
                    {lote.firstProfileId}–{lote.lastProfileId}): {lote.error}
                  </li>
                ))}
              </ul>
            ) : null}

            {syncState?.lastRun?.failures.length ? (
              <ul className="mt-3 flex flex-col gap-1 border-t border-line pt-3 text-xs text-muted">
                {syncState.lastRun.failures.map((fallo) => (
                  <li key={fallo.profileId} className="break-words">
                    <span className="text-foreground">{fallo.name}</span> (
                    {fallo.profileId}): {fallo.error}
                  </li>
                ))}
              </ul>
            ) : null}

            {syncState?.apiNotice ? (
              <p className="mt-3 break-words text-xs text-muted">
                Aviso de AoE4World: {syncState.apiNotice}
              </p>
            ) : null}
          </div>
        </div>
      </section>

      {pendingPlayers > 0 ? (
        <SectionCard
          id="solicitudes-pendientes"
          level={2}
          title="Solicitudes pendientes"
          description="Aprueba o rechaza para que la clasificación refleje el estado real."
          actions={
            <span className="text-sm tabular-nums text-muted">
              {pendingPlayers === 1 ? "1 pendiente" : `${pendingPlayers} pendientes`}
            </span>
          }
        >
          {/* Aprobar un alta sujeta a verificación no la aprueba: el bot manda un
              privado y sigue pendiente hasta que la persona confirme. Entra en la
              clasificación en la siguiente sincronización. */}
          <Callout tone="info">
            Aprobar un alta sujeta a verificación por Discord no la aprueba: el bot manda
            un privado y sigue pendiente hasta que la persona confirme. Entra en la
            clasificación en la siguiente sincronización, con 0 puntos y 0 partidas hasta
            que tenga partidas clasificatorias.
          </Callout>

          {/* La banda de avisos va una sola vez por cola y por encima de las filas:
              aquí viven los botones de estado (PlayerStatusActions), que ya solo
              usa esta cola, y su éxito se pinta ahí porque la fila afectada deja
              de estar pendiente. */}
          <div className="mt-4">
            <ActionFeedbackProvider>
              <ul className="divide-y divide-line">
                {pending.map((player) => (
                  <li
                    key={player.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <p className="break-words font-medium text-foreground">{player.name}</p>
                      <p className="mt-0.5 break-all text-xs text-muted">
                        AoE4World {player.profileId}
                        {player.contactEmail !== null ? ` · ${player.contactEmail}` : ""}
                        {twitchDetail(player)}
                      </p>
                      <VerificationBadge player={player} className="mt-1" />
                      {/* Con el modo streamers, la aprobación se rechaza si la ficha no
                          tiene canal. Se avisa en la propia cola para que el botón de
                          aprobar no falle sin explicación. Los tres canales del
                          formulario no incluyen el `twitchUrl` de AoE4World, que
                          también vale al aprobar; por eso el aviso dice "sin canal
                          declarado" y no "no se puede aprobar". */}
                      {streamingRequired &&
                      !hasDeclaredStreamChannel({
                        twitchChannel: player.twitchChannel,
                        youtubeChannel: player.youtubeChannel,
                        kickChannel: player.kickChannel,
                        twitchUrl: null,
                      }) ? (
                        <p
                          title="La edición exige al menos un canal de Twitch, YouTube o Kick para aprobar. El canal de Twitch que publica AoE4World también cuenta como respaldo."
                          className="mt-1 w-fit cursor-help rounded-full border border-loss/40 px-2 py-0.5 text-xs text-loss"
                        >
                          Sin canal declarado
                        </p>
                      ) : null}
                    </div>

                    <PlayerStatusActions
                      player={player}
                      canReverse={access === "superadmin"}
                      align="start"
                    />
                  </li>
                ))}
              </ul>
            </ActionFeedbackProvider>
          </div>
        </SectionCard>
      ) : null}

      {/* El alta es una acción secundaria del día a día: se pliega para no empujar
          la lista fuera de la primera pantalla, pero su titular sigue siendo un h2
          dentro del propio summary, así que no se pierde del esquema. */}
      <section>
        <details className="group border-t border-line pt-3">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-foreground transition-colors hover:text-accent-strong [&::-webkit-details-marker]:hidden">
            <h2 className="font-sans text-[1.1875rem] font-[650] leading-[1.3]">
              Añadir jugador
            </h2>
            <svg
              viewBox="0 0 12 12"
              aria-hidden="true"
              className="size-3 shrink-0 text-muted transition-transform motion-reduce:transition-none group-open:rotate-180"
            >
              <path
                d="M2.5 4.5 6 8l3.5-3.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </summary>
          <div className="mt-3">
            <PlayerForm
              countries={countries}
              disabled={!registrationOpen}
              discordVerificationEnabled={discordVerificationEnabled}
              streamingRequired={streamingRequired}
            />
          </div>
        </details>
      </section>

      <section>
        <h2 className="mb-3 font-sans text-[1.1875rem] font-[650] leading-[1.3]">
          Todos los jugadores
        </h2>

        {participantsRead.status === "degraded" ? (
          <EmptyState
            variant="flat"
            title="No se ha podido leer la lista de jugadores"
            body="La base de datos no ha respondido. Vuelve a intentarlo en unos minutos para ver el listado."
          />
        ) : (
          <ParticipantsBrowser
            participants={participants}
            countries={countries}
            canReverse={access === "superadmin"}
          />
        )}
      </section>
    </div>
  );
}
