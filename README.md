<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/hero-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="./assets/hero-light.svg">
  <img alt="Jarvis OS" src="./assets/hero-dark.svg" width="100%">
</picture>

<br>

Assistente pessoal **local-first** que utiliza um cofre Markdown (Obsidian) e **SQLite nativo** como base de dados local legível, integrando modelos locais via **Ollama**, daemon de voz offline e orquestração de agentes autônomos isolados em sandbox Linux (`bubblewrap`).

Todos os dados permanecem em `127.0.0.1` (ou rede privada Tailscale com autenticação por PIN assinado via HMAC-SHA256).

## Visão Geral da Arquitetura

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/arch-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="./assets/arch-light.svg">
  <img alt="Arquitetura do Jarvis OS" src="./assets/arch-dark.svg" width="100%">
</picture>

## Arquitetura e módulos

| Módulo | Descrição | Stack |
|---|---|---|
| **Web App (`app/`, `lib/`)** | Painel unificado com Hoje, Rotina determinística (sem LLM), Tarefas em calendário, Estudos, Saúde, Trabalho, Faculdade, Email, Spotify (PKCE) e Grafo local (`vis-network`) | Next.js 16, React 19, TypeScript, Tailwind CSS 4 |
| **Financeiro Local (`lib/db.ts`, `lib/data.ts`)** | Sincronização Open Finance (Pluggy SDK) persistida em SQLite local, cálculo de faturas/parcelas e consultas via chat com LLM local | `node:sqlite`, Pluggy SDK, Recharts, Ollama |
| **Voz Offline (`voz/`)** | Daemon de desktop com wake word local (`hey Jarvis`), transcrição em GPU, roteamento determinístico de comandos e síntese de voz neural em PT-BR com HUD GTK4 | Python, openWakeWord, faster-whisper, Piper TTS, GTK4 |
| **Desktop Server (`desktop/`)** | Servidor local leve em Python servindo painéis de controle, agenda, projetos e telemetria com design system unificado | Python (`http.server`), HTML, CSS |
| **Flow (`scripts/flow/`)** | Orquestrador de agentes autônomos de código (Claude Code / Codex) isolados em worktrees Git + sandbox Linux (`bubblewrap`), com balanceamento de cota, gate automatizado e revisão cruzada | TypeScript, Bash, `bwrap`, Git worktrees |
| **Chat Sync (`chat-sync/`)** | Extrator e reconciliador local que lê sessões de chat e propõe atualizações em notas Markdown no formato diff (dry-run e aplicação validada) | Node.js (`.mjs`), Ollama |

## Pré-requisitos

- **Node.js 22.5+** (para suporte nativo a `node:sqlite` e TypeScript)
- **Python 3.11+** (opcional, para o servidor desktop em `desktop/` e o daemon de voz em `voz/`)
- **Ollama** (opcional, para o chat local com `qwen2.5:7b` / `qwen2.5:3b`)

## Como executar (com dados fictícios de demonstração)

O projeto inclui um gerador de banco sintético (`scripts/demo.ts`) para testar todas as telas financeiras e o painel sem precisar configurar credenciais de Open Finance ou OAuth:

```bash
git clone https://github.com/renatocoder/jarvis-os.git
cd jarvis-os
npm install
cp .env.example .env.local

# Popula data/jarvis.db com contas, cartões, faturas e investimentos fictícios
npm run demo

# Inicia o servidor local em http://127.0.0.1:3000
npm run dev
```

Para configurar um PIN de acesso local (necessário ao acessar via rede/Tailscale):

```bash
npm run pin
```

## Testes

```bash
# Suíte TypeScript / Node (vault, finanças, rotina, auth HMAC, grafo, roteador e flow)
npm test

# Suíte do servidor desktop em Python
python -m unittest desktop/test_servidor.py

# Suíte da lógica e roteamento de voz em Python
python -m unittest voz/test_logica.py
```

## Estrutura do projeto

```text
jarvis-os/
├── app/               # Rotas Next.js (App Router) e endpoints de API locais
├── chat-sync/         # Reconciliador de sessões de IA para notas Markdown
├── components/        # Componentes React e sistema visual unificado
├── desktop/           # Servidor HTTP local em Python e telas desktop
├── lib/               # Regras de negócio, SQLite, parser Markdown, OAuth e testes
├── public/            # Service Worker (Web Push / PWA)
├── scripts/
│   ├── demo.ts        # Seed de dados financeiros sintéticos
│   ├── set-pin.ts     # Configuração de PIN local (HMAC-SHA256)
│   ├── systemd/       # Units de usuário opcionais para Linux
│   └── flow/          # Orquestrador de agentes em sandbox bubblewrap + gate
├── voz/               # Daemon de voz offline (wake word, STT, TTS e janela GTK4)
└── .env.example       # Variáveis de ambiente opcionais (todas vazias por padrão)
```

## Privacidade e segurança

- **Zero dados pessoais no repositório**: notas, banco SQLite (`data/`), tokens OAuth e `.env.local` ficam fora do controle de versão.
- **Confinamento de caminho (`lib/vault.ts`)**: proteção contra *path traversal* e symlinks externos, além de bloqueio explícito de pastas reservadas (`ia/` e `privado/`).
- **Sandbox de agentes (`scripts/flow/jaula.sh`)**: agentes autônomos rodam sob `bwrap` enxergando apenas a worktree temporária, sem acesso a `data/`, `.env.local`, cofre Markdown ou chaves SSH.

## Licença

Distribuído sob a licença [MIT](LICENSE).
