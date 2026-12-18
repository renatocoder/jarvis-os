import { notFound } from "next/navigation";
import { TerminalFlow } from "@/components/TerminalFlow";

export default async function JanelaFlow({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^t\d{10}-[0-9a-f]{8}$/.test(id)) notFound();
  return <div className="fixed inset-0 z-[70] overflow-auto bg-bg p-3">
    <TerminalFlow tid={id} telaCheia />
  </div>;
}
