/**
 * Estado compartido de los formularios de objetos del panel.
 *
 * Vive aparte de [`actions.ts`](./actions.ts) por una razón de Next: un fichero con
 * `"use server"` **solo puede exportar funciones asíncronas**, y una constante
 * exportada desde allí revienta al registrar las acciones (`A "use server" file can
 * only export async functions`). El tipo y los valores iniciales tienen que poder
 * importarlos también los componentes de cliente que pinten el formulario.
 */

/** Lo que devuelven las acciones; `ok` distingue el aviso del error. */
export type ObjectActionState = {
  ok: boolean;
  message: string;
};

/**
 * Estado inicial de los dos formularios.
 *
 * Empieza en `ok` con el mensaje vacío: no hay ningún error que enseñar todavía. La
 * página pinta el mensaje solo cuando no está vacío.
 */
export const INITIAL_THROW_OBJECT_STATE: ObjectActionState = { ok: true, message: "" };

export const INITIAL_FULFILL_OBJECT_STATE: ObjectActionState = { ok: true, message: "" };

/**
 * Estado del botón de **reenviar el privado** (issue 284).
 *
 * Es otro formulario y otro mensaje, así que no comparte estado con los de lanzar y
 * cumplir: el aviso de uno no puede quedar pegado al otro.
 */
export const INITIAL_RESEND_OBJECT_STATE: ObjectActionState = { ok: true, message: "" };

/**
 * Estado del formulario de **alta manual por rendición**.
 *
 * Es la excepción revisada a mano para Reliquia y Monumento, con su propio mensaje
 * para no mezclarse con los de lanzar o cumplir.
 */
export const INITIAL_GRANT_OBJECT_STATE: ObjectActionState = { ok: true, message: "" };
