import { FinanceTabs } from "@/components/Client";

// No celular o financeiro tem as próprias abas (no PC elas ficam na barra lateral).
export default function FinanceiroLayout({ children }: LayoutProps<"/financeiro">) {
  return (<><FinanceTabs />{children}</>);
}
