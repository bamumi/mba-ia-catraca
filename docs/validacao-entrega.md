# Validação de entrega — fase 311

29/12/2026, Belo Horizonte. O código de execução é o mesmo do commit de implementação avaliado, `900056548798a8b9188dcc9f91a01c7b0ac2771c`. As alterações após as avaliações são de documentação e integração do histórico remoto.

- **Avaliação independente.** Dois avaliadores Codex com GPT-6.2 Astra, separados dos implementadores, reavaliaram as seis funcionalidades contra seus contratos. Cada execução passou nos 30 testes e nos 11 grupos HTTP. Os relatórios separados, com seus limites, estão em `docs/features/f0*/evaluations`; os originais anteriores estão preservados.
- **Docker Compose, verificação complementar.** Em projeto isolado com banco vazio e porta local de teste, a imagem subiu saudável e a seed permitiu o login. O fluxo HTTP passou nos 11 grupos, com E4 e E5 retornando cada um exatamente 5 respostas 202 e 25 respostas 409. O reinício preservou a contagem de contas, eventos e ingressos.
- **Navegador, verificação complementar.** No serviço Docker local, conferimos o formulário de entrada, a sessão de participante, a página Meus ingressos, a saída e o texto “Ingressos esgotados” na vitrine. Essa checagem visual não substitui o roteiro completo de integração HTTP.
- **PRs da wave paralela.** Os PRs [#1 F01](https://github.com/bamumi/mba-ia-catraca/pull/1) e [#2 F02](https://github.com/bamumi/mba-ia-catraca/pull/2) foram integrados no GitHub com os commits originais. No dia 17/12, F01 foi de 18:04:16 a 18:04:58, e F02 de 18:04:25 a 18:04:40 (Brasília). Em ambos os sentidos, o primeiro commit de um PR antecede o último do outro.
- **Dados.** A validação usou apenas contas, cartões e pagamentos simulados, sem deploy nem transações reais.
