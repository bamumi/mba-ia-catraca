# F05 · Operação
Under owner authorization and a transaction, valid check-in claims ticket once without changing ticket status. Reject invalid code/other event before cancelled event, then not confirmed, then already checked in. Cancellation atomically changes published event to cancelled, all current confirmed to refunded and pending to cancelled. Dashboard uses one consistent database query, prices saved per ticket, and zero capacity on cancelled event.

## API do domínio

`createOperationsService(db)` usa a mesma conexão SQLite e as tabelas de eventos e ingressos já inicializadas por F03/F04. O chamador passa a conta autenticada e o ID do evento; a operação valida papel e propriedade novamente.

- `checkIn(account, eventId, code)` retorna `{ message }` com uma das cinco mensagens exatas da regra R10, na ordem do contrato.
- `cancel(account, eventId)` retorna `{ eventId, status: 'cancelled', refunded, cancelled }`, com contagens das transições gravadas.
- `dashboard(account, eventId)` retorna `{ confirmed, pending, checkedIn, availableSeats, revenueCents, refunded }`, todos números.
- `OperationError.code` é `forbidden` (papel inválido), `event_not_found` (evento inválido, ausente ou de terceiro) ou `invalid_transition` (tentativa de cancelar evento que não está publicado). Nenhum dado é revelado sobre o evento de terceiro.
