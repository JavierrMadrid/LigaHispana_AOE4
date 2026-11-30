import type { ReactNode } from "react";
import { Inter } from "next/font/google";
import "./access.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-access-inter",
  display: "swap",
});

/**
 * Marco de las superficies de acceso: `/login`, la alta de contraseña y
 * `/sin-acceso`.
 *
 * No monta cabecera ni pie —la tarea es entrar y la salida vive en la tarjeta—.
 * Sí devuelve los tokens de la casa, porque estas rutas quedan fuera del armazón
 * público, y carga Inter, que es la tipografía funcional del sitio. Cinzel llega
 * del layout raíz y viste la marca y el titular.
 */
export function AccessShell({ children }: { children: ReactNode }) {
  return <main className={`access-shell ${inter.variable}`}>{children}</main>;
}

/** La tarjeta mínima del acceso, compartida por las tres pantallas y el modal. */
export function AccessPanel({ children }: { children: ReactNode }) {
  return <div className="access-panel">{children}</div>;
}
