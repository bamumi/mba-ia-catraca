# Contrato F01
Ambiente: Node.js 24 LTS, módulos nativos, sem npm install. Rode `node --test tests/identity.test.mjs` a partir da raiz.
 
| Item | Critério | Evidência |
|---|---|---|
| F01-C1 | Cadastro normaliza e-mail, impede duplicata e força papel de participante independentemente da entrada | teste de cadastro e duplicata |
| F01-C2 | Senhas iguais têm hashes diferentes, autenticação aceita só credencial correta, e respostas públicas não carregam segredo | testes de hash e login |
| F01-C3 | Seed repetível cria dois organizadores e um participante, sem sobrescrever conta | testes de seed repetida e colisão |
| F01-C4 | Token opaco é único, salvo só como digest; sessão sobrevive à reabertura do SQLite, expira e pode ser revogada | teste de sessão persistida |
| F01-C5 | Apenas organizador titular passa a política de gestão | teste de matriz de papéis |
| X01 (F01→F03; R13) | A cria/edita E1; B, participante e visitante não veem nem operam E1, inclusive por URL | integração após F03/F06; C5 prova apenas a política de base |
| X02 (F01→F04; R06/R09) | Cada participante vê suas compras; compra parceira nunca cria vínculo por e-mail | integração após F04/F06; ID autenticado é a dependência entregue aqui |
| X07 (F01→F06) | Login/logout e papéis na UI; chave inválida de parceiro devolve 401 antes da validação do corpo | integração após F06; C1–C5 não comprovam middleware HTTP |
 
Os itens X01, X02 e X07 permanecem pendentes até as respectivas integrações. Não marcar como aprovados a partir de testes unitários.
