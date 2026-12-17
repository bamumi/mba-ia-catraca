# Catraca · PRD inicial
Referência: fase 311, Desafios Técnicos do MBA Full Cycle. O produto é um MVP local de venda e check-in de ingressos para eventos pequenos. Pagamentos são simulados. Cada feature será avaliada em sessão separada da implementação; relatório novo para cada rodada, sem edição retroativa.
 
## Arquitetura
Node.js 24 LTS, HTTP e páginas renderizadas pelo servidor; SQLite local (node:sqlite), Docker e scripts reproduzíveis. Dinheiro em centavos. Compra, edição de capacidade, cancelamento, check-in e resultado do gateway compartilham transações de escrita. O processo grava apenas final simulado do cartão/resultado programado, nunca o cartão completo. Worker retoma pagamentos pendentes usando os prazos persistidos; só pode atualizar um ingresso ainda pendente de evento publicado. Cancelamento transforma todos os ingressos elegíveis na mesma transação. Autorização por sessão e checagem de propriedade na operação de gestão, nunca só na interface.
 
## Dependências e waves
| ID | Feature | Consome | Provê |
|---|---|---|---|
| F01 | Identidade | — | hash/verificação de senha, seed de papéis, sessão |
| F02 | Gateway simulado | — | contrato puro de validação, resultado e atraso |
| F03 | Eventos e gestão | F01 | CRUD de eventos, publicação, visibilidade e autorização R01–R04/R13 |
| F04 | Compra e ingressos | F01, F02, F03 | reserva concorrente, preço da compra, estado e Meus ingressos R03/R05–R09 |
| F05 | Check-in, cancelamento e painel | F03, F04 | operação do organizador, consistência e receita R10–R12 |
| F06 | Web e API parceira | F01, F03, F04, F05 | vitrine, gestão de URL própria, interface de conta e três endpoints fixos |
 
Wave 1 (paralela): F01 + F02. Wave 2: F03. Wave 3: F04. Wave 4: F05. Wave 5: F06. Harness e integração final orquestram todas. Contratos detalhados antes da implementação em cada wave.
 
## Critérios entre features
- X01 F01→F03: organizador A cria/edita o próprio evento; B, participante e visitante não veem E1 por URL nem conseguem operá-lo (R13).
- X02 F01→F04: participante vê apenas suas compras; compras parceiras não vinculam a contas, mesmo se o e-mail coincidir (R06/R09).
- X03 F02→F04: reserva nasce pendente e ocupa vaga; recusa devolve a vaga; aprovação não duplica a venda (R05/R06/R08).
- X04 F03→F04: rascunho/cancelado não vende; mudança de preço afeta só compras novas; redução abaixo da ocupação falha (R02/R03/R07).
- X05 F03→F05: autorização de dono protege check-in, painel e cancelamento; cancelado é terminal (R11/R13).
- X06 F04→F05: ambos os canais entram no check-in e no painel; receita soma centavos congelados; cancelamento seguido de retorno tardio não reativa ingresso (R10–R12).
- X07 F01→F06: login/logout e escopo de papéis na interface; falha de autenticação parceira retorna 401 antes de validar corpo.
- X08 F03→F06: vitrine/API não mostram rascunho ou cancelado; gestão tem URL própria (R01/R02/R04).
- X09 F04→F06: vitrine e API concorrem pela mesma lotação, API devolve 202/409, Meus ingressos mostra estado e código (R05–R09).
- X10 F05→F06: UI mostra resultados exatos de check-in e painel, e API observa estorno/cancelamento mesmo após resposta tardia (R10–R12).
 
## Gates finais
Clone limpo, Docker sobe com seed repetível sem chaves reais. Fluxo oficial do avaliador ponta a ponta; duas ondas de 30 compras simultâneas para lotação 5 devem dar 5×202 e 25×409 por evento; testar atualização de preço mantendo histórico, retorno tardio após cancelamento, URL direta com outro papel e subida/reinício/derrubada. Documentar links dos PRs paralelos, tempos dos commits, estado real e relatórios independentes.
 
## Fora de escopo
Deploy, pagamento real, e-mail/notificações, app mobile, ênfase em design, cadastro de organizador, compra de múltiplos ingressos, mapa de assentos, transferência/cancelamento pelo participante e atualização em tempo real.
