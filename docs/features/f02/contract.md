# Contrato · F02

Pré-requisito: Node.js 24 LTS. Executar `node --test tests/gateway.test.mjs`.

## API pública de src/gateway.mjs

- `isValidCardNumber(cardNumber)` retorna booleano. Aceita apenas string
  primitiva de exatamente 16 dígitos ASCII, sem coerção nem separadores.
- `schedulePayment(cardNumber, { now, chooseDelay } = {})` rejeita entrada
  inválida com `TypeError` antes de chamar as funções injetadas. Retorna
  sincronamente `{ decision: 'approved' | 'declined', dueAt: number }`.
  `now()` fornece o instante Unix em milissegundos (padrão `Date.now`);
  `chooseDelay(minMs, maxMs)` fornece milissegundos inteiros em uma
  janela inclusiva (por padrão sorteados uniformemente). `dueAt` é
  `now() + delay`. Não retornar cartão completo nem sufixo.
- O consumidor deve persistir apenas o resultado e o prazo, nunca o cartão.
 
## Itens verificáveis

| Item | Critério | Evidência |
|---|---|---|
| G01 | R06: cartão inválido é identificado antes de criar a compra | Testar tipo, tamanho, espaços, controles e dígitos não ASCII; verificar que nenhuma dependência foi chamada. A ausência de ingresso inválido será verificada na integração. |
| G02 | R06/R08: decisão e janela para cada classe da tabela | Teste determinístico em ambos os extremos, incluindo o caso padrão; rodada com configuração real e sem timers. |
| G03 | R06: programar sem aguardar gateway nem guardar dados de cartão | A chamada retorna objeto direto contendo somente decisão e prazo. |
| G04 | X03/R05/R06/R08: o plano alimenta a compra pendente e o worker | Na integração F04, testar cartão lento com recusa: 202 pendente, ocupa a última vaga, libera só na recusa. Aprovação confirma uma vez, inclusive após reprocessamento. Não é verificável no módulo isolado. |
