# F02 · Simulador de pagamento

Módulo puro de decisão e agendamento, sem chamadas de rede, espera, timers,
credenciais ou armazenamento próprio. Testar exclusivamente cartões sintéticos.

| Últimos quatro dígitos | Decisão | Janela inclusiva em milissegundos |
|---|---|---|
| 0001 | `approved` | 2000–5000 |
| 0002 | `declined` | 2000–5000 |
| 0003 | `approved` | 30000–40000 |
| 0004 | `declined` | 30000–40000 |
| Demais | `declined` | 2000–5000 |

A compra recebe um plano e o persiste junto ao ingresso pendente. O worker
consome o plano na hora marcada, com guarda transacional no estado pendente.
Este módulo não confirma ingressos e não decide lotação, estorno ou cancelamento.
