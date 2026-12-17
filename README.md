# Catraca
Projeto do MBA Full Cycle (fase 311), em desenvolvimento local. Vitrine, venda simulada, gestão e check-in de eventos pequenos. Sem deploy ou pagamentos reais.
 
## Como rodar
Pré-requisitos de entrega: Git, Docker Engine/Desktop com Docker Compose v2 e Node 24 LTS para os gates. Em Linux/macOS ou WSL:
 
```sh
./scripts/up.sh
./scripts/gates.sh
./scripts/down.sh
```
 
Subida limpa end-to-end e fluxo do avaliador ainda não validados. A subida monta volume para SQLite e a derrubada preserva o banco. O ambiente é local: não exponha o serviço ou use cartão real.
 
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
- F02 calcula a decisão e o prazo sem persistir dados de cartão. F04 executará o resultado assíncrono de agenda durável, inclusive após reinício.
- Sessões separadas avaliam artefatos em commits exatos; os relatórios preliminares não substituem gates entre features nem confirmação em Docker.
