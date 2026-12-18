"use client";

import Nav from "@/components/Nav";
import Chat from "@/components/Chat";
import { Main } from "@/components/Main";
import { Music } from "@/components/Music";

export default function Casca({ children }: { children: React.ReactNode }) {

  return (
    <>
      <Nav />
      <Main>{children}</Main>
      <Chat />
      <Music />
    </>
  );
}
