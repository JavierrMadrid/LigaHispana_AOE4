/**
 * Créditos de la liga, en un solo sitio.
 *
 * Cada grupo reúne su rótulo y los nombres que le corresponden, y de aquí beben
 * los tres sitios donde se pintan —el pie heredado, el de la portada y la
 * sección de organización de las reglas—, así que sumar a alguien o corregir un
 * nombre es una línea y no tres copias. La forma la pone `credits-block.tsx`.
 *
 * El patrocinador no se repite aquí: su bloque —rótulo, escudo y firma— vive
 * aparte en los dos pies y en la lista solo queda la persona que administra.
 */
export type CreditGroup = {
  /** Qué papel cumple el grupo. Va pequeño y en mayúsculas. */
  label: string;
  names: string;
};

export const CREDITS: readonly CreditGroup[] = [
  {
    label: "Organizadores",
    names: "Zidos_jm (Javier Madrid) y Luskaner",
  },
  {
    label: "Colaboradores",
    names: "SwaggyProfesor y Scidev",
  },
  {
    label: "Administradores",
    names: "[Real] Tele_fm",
  },
];
