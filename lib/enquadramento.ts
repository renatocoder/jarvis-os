export const ORIGENS_DESKTOP = ["http://127.0.0.1:3100", "http://localhost:3100"] as const;

// Sem curingas: outras portas e nomes do PC não podem enquadrar o Jarvis.
export function politicaEnquadramento() {
  return `frame-ancestors 'self' ${ORIGENS_DESKTOP.join(" ")}`;
}
