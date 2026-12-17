# F01 · Identidade

A conta autenticada tem `{id, name, email, role}`. Papéis persistidos: `organizer` e `participant`. Visitante não tem conta na sessão. Cadastro público não aceita papel nem ID escolhido pelo cliente: sempre emite um novo participante. Organizadores vêm da seed. Não inclui autorização de não titulares sobre objetos de outras features; consumidores devem comparar o ID retornado com o dono do recurso.

## Interface entregue
- `normalizeEmail(value)`: trim e minúsculas, formato básico e limite 254, ou `null`.
- `hashPassword(password)`: string versionada com sal aleatório/scrypt; rejeita senha vazia ou maior que 256 caracteres. `verifyPassword(password, encoded)` retorna booleano, sem propagar erro de hash malformado.
- `createSqliteIdentityStore(db)`: usa uma conexão `node:sqlite` já aberta, cria `accounts` e `sessions` se necessário e devolve adaptador. Armazena somente email normalizado, hash da senha e hash do token. O chamador controla abertura e fechamento.
- `createIdentityService(store, {now = Date.now, ttlMs = 28_800_000} = {})`: `registerParticipant({name,email,password})` retorna conta pública; entrada inválida lança `IdentityError` código `invalid_registration`, e e-mail existente lança `email_taken`. `login({email,password})` devolve `{account,token,expiresAt}` ou `null`. `resolveSession(token)` devolve conta pública ou `null`; `logout(token)` revoga e é idempotente. `seedDemoAccounts()` garante as três contas de demonstração e devolve as contas públicas; não altera contas preexistentes; colisão da demonstração com outro papel/ID é erro explícito.
- `DEMO_ACCOUNTS`: duas contas organizadoras e uma participante, reservadas para execução local. Usar a exportação como referência ao README.
- `canManageEvent(account, ownerId)`: verdadeiro apenas para organizador com ID igual ao dono; não substitui validação no ponto de mutação. F06 é responsável por cookie HttpOnly/SameSite, autenticação de parceiro e status HTTP.

O token de sessão é aleatório, de 256 bits; o armazenamento indexa SHA-256 do token, nunca o token original. O vínculo depende do ID e da expiração da sessão. O prazo expirado não se renova automaticamente. A senha usa scrypt com parâmetros fixos e sal de 16 bytes; comparações usam timingSafeEqual e login com e-mail desconhecido executa uma derivação equivalente.
