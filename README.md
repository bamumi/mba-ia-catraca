# Catraca
Projeto do MBA Full Cycle (fase 311), em desenvolvimento local. Vitrine, venda simulada, gestão e check-in de eventos pequenos. Sem deploy ou pagamentos reais.

## Como rodar
Pré-requisitos de entrega: Git, Docker Engine/Desktop com Docker Compose v2 e Node 24 LTS para os gates. Em Linux/macOS ou WSL:

```sh
./scripts/up.sh
./scripts/gates.sh
./scripts/down.sh
```

A subida monta volume para SQLite e a derrubada preserva o banco. O ambiente é local: não exponha o serviço ou use cartão real. A validação da inicialização, seed, derrubada e reinício no Docker está pendente.

### Desenvolvimento e verificação HTTP
Sem Docker, a aplicação também roda localmente em Node 24. Use um banco descartável para o fluxo do corretor, que cria eventos e contas de teste:

```sh
CATRACA_DB="$(mktemp -d)/catraca.sqlite" HOST=127.0.0.1 PORT=3000 node src/server.mjs
# Em outro terminal:
node scripts/verify-flow.mjs http://127.0.0.1:3000
```

O roteiro leva aproximadamente um minuto por usar as janelas do gateway de demonstração sem acelerá-las. Ele inclui duas rajadas de 30 compras para eventos de cinco vagas, recebendo 5 HTTP 202 e 25 HTTP 409 em cada rodada.
Validação em clone limpo com Node 24: 30 testes automatizados e 11 grupos HTTP passaram. Os relatórios independentes registram também o reinício, o isolamento e os cenários de cancelamento. Isso não comprova Docker Compose nem substitui os PRs públicos.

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
- Wave 1: duas branches locais com commits sobrepostos; o GitHub ainda não foi publicado e nenhum PR foi criado. Para PRs genuínos, a base de publicação deve preceder os merges locais e as duas branches devem preservar seus commits originais.

## Decisões
- Node 24 simplifica execução e Docker sem instalar runtimes adicionais; SQLite local é suficiente para o MVP.
- R07: ocupação e reserva devem acontecer com lock de escrita na mesma transação SQL. Preço histórico fica em centavos no ingresso. [Transações SQLite](https://sqlite.org/lang_transaction.html).
- F02 calcula decisão e prazo sem persistir o cartão. F04 grava os dois campos com a compra e o worker consulta pagamentos devidos, inclusive depois de reiniciar. Só um ingresso ainda pendente de evento publicado muda de estado.
- Sessões separadas avaliam artefatos em commits exatos; os relatórios preliminares não substituem gates entre features nem confirmação em Docker.
