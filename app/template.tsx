import { ViewTransition } from "react";

// Template (não layout): remonta a cada navegação, então só trocar de página dispara a transição.
// O router.refresh() de 1 minuto mantém a mesma instância e não anima.
export default function Template({ children }: { children: React.ReactNode }) {
  return <ViewTransition enter="page" exit="page" default="none">{children}</ViewTransition>;
}
