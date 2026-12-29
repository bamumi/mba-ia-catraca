# Catraca
Projeto do MBA Full Cycle (fase 311), entrega para execução local. Vitrine, venda simulada, gestão e check-in de eventos pequenos. Sem deploy ou pagamentos reais.

## Como rodar
Pré-requisitos de entrega: Git, Docker Engine/Desktop com Docker Compose v2 e Node 24 LTS para os gates. Em Linux/macOS ou WSL:

```sh
./scripts/up.sh
./scripts/gates.sh
./scripts/down.sh
```

A subida monta volume para SQLite e a derrubada preserva o banco. O ambiente é local: não exponha o serviço ou use cartão real. A inicialização, a seed e a persistência no reinício do Docker foram verificadas em um projeto Compose isolado.

### Desenvolvimento e verificação HTTP
Sem Docker, a aplicação também roda localmente em Node 24. Use um banco descartável para o fluxo do corretor, que cria eventos e contas de teste:

```sh
CATRACA_DB="$(mktemp -d)/catraca.sqlite" HOST=127.0.0.1 PORT=3000 node src/server.mjs
# Em outro terminal:
node scripts/verify-flow.mjs http://127.0.0.1:3000
```

O roteiro leva aproximadamente um minuto por usar as janelas do gateway de demonstração sem acelerá-las. Ele inclui duas rajadas de 30 compras para eventos de cinco vagas, recebendo 5 HTTP 202 e 25 HTTP 409 em cada rodada.
Validação em clone limpo com Node 24: 30 testes automatizados e 11 grupos HTTP passaram. Os relatórios independentes registram também o reinício, o isolamento e os cenários de cancelamento. A [validação da entrega](docs/validacao-entrega.md) distingue a revisão independente, o teste em Docker e a verificação no navegador.

## Endereços
- Web: http://localhost:3000
- API: http://localhost:3000/api/partner
- Saúde: http://localhost:3000/health

## Credenciais de demonstração
| Conta | E-mail | Senha |
|---|---|---|
| Organizador A | organizador.a@example.test | Catraca-demo-A! |
| Organizador B | organizador.b@example.test | Catraca-demo-B! |
| Participante | participante@example.test | Catraca-demo-P! |

Chave de parceiro local: `catraca-demo-partner-key`. São dados fictícios, não reutilizar em outros ambientes.

## Mapa dos artefatos
- [PRD com regras, waves e dependências](docs/prd.md)
- [Specs, planos, contratos e avaliações](docs/features)
- [Estado real de implementação e avaliações](docs/project-state.json)
- [Comandos, restrições e mapa para agentes](AGENTS.md)
- Wave 1: [PR #1 — F01 Identidade](https://github.com/bamumi/mba-ia-catraca/pull/1) e [PR #2 — F02 Gateway simulado](https://github.com/bamumi/mba-ia-catraca/pull/2). Os dois estão integrados à main; os commits originais se sobrepõem de 18h04min25s a 18h04min40s em 17/12/2026 (Brasília).

## Decisões
- Node 24 simplifica execução e Docker sem instalar runtimes adicionais; SQLite local é suficiente para o MVP.
- R07: ocupação e reserva devem acontecer com lock de escrita na mesma transação SQL. Preço histórico fica em centavos no ingresso. [Transações SQLite](https://sqlite.org/lang_transaction.html).
- F02 calcula decisão e prazo sem persistir o cartão. F04 grava os dois campos com a compra e o worker consulta pagamentos devidos, inclusive depois de reiniciar. Só um ingresso ainda pendente de evento publicado muda de estado.
- Sessões separadas avaliam artefatos em commits exatos; os relatórios preliminares não substituem a reavaliação independente nem os testes de integração.
