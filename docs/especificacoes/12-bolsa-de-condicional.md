# Bolsa de condicional

Especificação da [issue 12](https://github.com/guimadois/gestao-estoque/issues/12). Situação: aprovada em 03/12/2026.

## Resumo

Uma **bolsa** registra as peças que uma cliente levou para provar em casa.

1. **Abrir:** as peças saem do disponível, mas continuam sendo da loja.
2. **Fechar:** cada peça vira **devolvida** ou **vendida**, de uma vez ou em partes.
3. **Terminar:** a bolsa fecha sozinha quando não falta nenhuma peça.

Exemplo: a loja tem 10 unidades de cada uma de 3 peças. Uma unidade de cada vai na bolsa.

| Momento | Peça A | Peça B | Peça C | Vendas |
|---|---|---|---|---|
| Antes | 10 disponíveis | 10 disponíveis | 10 disponíveis | 0 |
| Bolsa aberta | 9 + 1 na bolsa | 9 + 1 na bolsa | 9 + 1 na bolsa | 0 |
| A e B devolvidas, C vendida | 10 disponíveis | 10 disponíveis | 9 disponíveis | 1 (peça C) |

## Decisões confirmadas

Respostas às três perguntas que a issue deixou abertas.

| Pergunta | Decisão | Motivo | Se mudar |
|---|---|---|---|
| Prazo padrão? | 3 dias corridos, editável ao abrir | Dá tempo de provar sem prender a peça por muito tempo | Muda um número na tela |
| Quem abre e fecha? | Dono, admin e vendedor | O vendedor já vende e já vê os clientes | Muda a permissão nas duas funções novas e os botões |
| Limite de peças? | Não há, só o que está disponível | Evita travar uma venda boa | Entra uma checagem ao abrir |

## Regras

**Abrir**
- São obrigatórios: cliente, telefone, prazo e ao menos uma peça.
- A saída é hoje ou uma data passada. O prazo não pode vir antes da saída.
- Cada peça aparece uma vez por bolsa, com quantidade inteira maior que zero.
- Se faltar estoque de uma peça, nada é gravado.
- A bolsa guarda o preço do dia. Ele é só a sugestão na hora da venda.

**Fechar**
- Para cada peça, informe quantas foram devolvidas e quantas foram vendidas. As outras continuam com a cliente.
- Devolvidas e vendidas, somadas, não podem passar do que ainda está com a cliente.
- Se houver vendida, pedem-se preço, pagamento e desconto. O desconto vale para a venda toda, como na tela Venda.
- Cada fechamento parcial com peça vendida gera uma venda separada.
- A venda leva o nome de quem fechou e a data do fechamento, porque foi quando a cliente comprou.

**Sempre**
- Cada gravação acontece inteira ou não acontece. Reenviar o mesmo pedido não repete a operação.
- Dono, admin e vendedor veem as bolsas. Quem tem papel "Só leitura" vê só a quantidade em condicional, nunca a cliente nem o telefone.
- O motivo gravado no histórico não leva nome nem telefone, porque a equipe toda lê o histórico.
- Peça com unidade em bolsa aberta não pode ser excluída.
- Bolsa está **atrasada** quando está aberta e o prazo é anterior a hoje, no fuso de São Paulo. No dia do prazo ainda não está.

**Correções**
- Peça vendida por engano: o dono estorna a venda. A peça volta ao disponível e a bolsa não reabre.
- Peça devolvida por engano: abra outra bolsa.
- Peça perdida pela cliente sem pagamento: marque como devolvida e o dono faz um ajuste.
- Movimentos "Condicional" e "Retorno" não podem ser estornados sozinhos, porque a bolsa ficaria errada.

## Telas

**Condicionais** (nova, em Dia a dia, depois de Histórico; não aparece para "Só leitura")
- Abre nas bolsas em aberto. As atrasadas vêm primeiro, com selo "Atrasada há N dias". Depois, pelo prazo.
- Cada linha mostra cliente, telefone, peças pendentes, saída, prazo e quem abriu.
- Filtro: em aberto, atrasadas, fechadas e todas. O número no menu conta as atrasadas.
- **Abrir bolsa:** formulário com busca de peças; só mostra peças disponíveis.
- **Fechar:** por peça, campos Devolvidas e Vendidas, ambos em 0. O botão "Devolver tudo" preenche o resto. Pagamento, desconto e total só aparecem se houver venda.

**Estoque**
- O número grande continua sendo o disponível para venda. Ao lado, "+1 em condicional".
- Quem vê clientes também vê com quem está e o prazo. Na grade, essa informação não pode depender só de passar o mouse.
- O resumo do topo ganha "Em condicional". Os valores a preço de venda e pelo custo passam a incluir essas peças.
- A planilha ganha a coluna "Em condicional".
- Uma peça sem disponível e com unidade na bolsa continua "Esgotada" para venda.

**Outras**
- Histórico: tipos "Condicional" e "Retorno", sem botão Estornar.
- Ajuste: lembrar que se conta só o que está na loja, sem as bolsas.
- Reposição: a conta de "comprar" desconta as peças em condicional, para não comprar o que pode voltar. Mostrar a quantidade na linha.
- Relatórios: nada muda. Bolsa não conta como venda.
- Backup: citar as bolsas no texto.

## Banco

Uma migração nova. As antigas não mudam.

**Dados**

| Onde | O que entra |
|---|---|
| `bolsas` (nova) | `id`, `cliente` (1 a 80), `telefone` (1 a 30), `saida`, `prazo` (date), `aberta_em`, `aberta_por_id`, `aberta_por_nome`, `fechada_em`, `fechada_por_id`, `fechada_por_nome` |
| `bolsa_itens` (nova) | `id`, `bolsa_id`, `produto_id`, `qtd`, `preco`, `devolvida`, `vendida`. Único por bolsa e produto. `devolvida + vendida <= qtd` |
| `produtos` | `em_condicional int not null default 0 check (>= 0)` |
| `movimentos` | `bolsa_id`; tipos `condicional` e `retorno` |
| `vendas` | `bolsa_id` |

`em_condicional` fica em `produtos` porque o papel "Só leitura" precisa do número sem ler as bolsas.

As tabelas novas têm RLS, só leitura para dono e vendedor (o admin vale como dono), e entram em `supabase_realtime`. O app passa a escutá-las.

**`abrir_bolsa(p_id, p_itens, p_cliente, p_telefone, p_saida, p_prazo)`**
1. Confere o papel, trava por `p_id` e, se a bolsa já existe, devolve o mesmo id.
2. Grava bolsa e itens.
3. Move cada peça com tipo `condicional` e delta negativo, em ordem de `produto_id` para não haver travamento entre pedidos.

`p_itens`: `[{produto_id, qtd}]`. `p_saida` nula significa agora.

**`fechar_bolsa(p_id, p_bolsa, p_itens, p_pagamento, p_desconto)`**
1. Confere o papel e trava por `p_id`. Se já há movimento com `chave = p_id` nesta bolsa, devolve sem repetir. Se a chave for de outra coisa, recusa.
2. Trava a bolsa com `for update` e confere os itens. Recusa fechamento sem nenhuma peça.
3. Move **todas** as peças resolvidas com tipo `retorno` e delta positivo, em ordem de `produto_id`. O primeiro movimento usa `chave = p_id`.
4. Se houver vendidas, chama `registrar_venda` com `p_id` e preenche `vendas.bolsa_id`.
5. Atualiza os itens. Se nada falta, grava quem fechou e quando.

`p_itens`: `[{produto_id, devolvida, vendida, preco}]`.

A peça vendida gera dois movimentos: Retorno +1 e Venda −1. Assim a venda passa pela mesma regra já testada e o saldo do histórico bate. Outra pessoa não consegue pegar a peça no meio, pois ela fica travada até o fim.

**Funções que mudam**
- `privado.mover`: recebe `p_bolsa`; nos dois tipos novos, `em_condicional` muda no sentido contrário de `qtd`. Apagar a versão antiga e recriar, com o mesmo `revoke`, para não ficarem duas.
- `registrar_movimento` e `receber_encomenda`: o custo médio passa a usar `qtd + em_condicional`. Com 8 disponíveis e 2 na bolsa a R$ 40, entrando 10 a R$ 60, o certo é R$ 50,00; sem essa mudança daria R$ 51,11.
- `estornar`: recusa `condicional` e `retorno`.
- `excluir_produto`: recusa se `em_condicional > 0`, na mesma instrução que arquiva.
- `baixar_backup`: inclui as duas tabelas e passa a `versao` 2, para o app antigo não restaurar sem as bolsas.
- `restaurar_backup`: aceita versões 1 e 2; trata `em_condicional` ausente como 0; restaura `bolsas` e `bolsa_itens` após `produtos` e antes de `vendas` e `movimentos`; inclui `vendas.bolsa_id` na lista de colunas; trava as tabelas novas e exige que estejam vazias.

As duas funções públicas novas seguem o padrão atual: `revoke` de `public` e `anon`, `grant` para `authenticated`.

## Testes

Em `tests/regras.test.mjs`:
- [ ] Bolsa com 3 peças, 2 devolvidas e 1 vendida: estoque, `em_condicional`, venda, desconto, relatório e histórico certos.
- [ ] O mesmo resultado em fechamentos parciais; a bolsa só fecha no último.
- [ ] Falta de estoque em uma peça não grava nada. Quantidade, prazo e data inválidos são recusados.
- [ ] Fechar mais do que falta, fechar sem peças e fechar bolsa já fechada são recusados. Erro na venda desfaz também as devoluções.
- [ ] Bolsa aberta não muda o relatório.
- [ ] Reenviar abertura ou fechamento não repete.
- [ ] Vendedor abre e fecha. Leitor, conta pendente e sem login não abrem, não fecham e não leem bolsas.
- [ ] Estorno de `condicional` e `retorno` recusado; estorno da venda devolve a peça ao disponível.
- [ ] Excluir peça em bolsa é recusado. Custo médio dá R$ 50,00 no exemplo acima.
- [ ] Backup com bolsa aberta restaura igual. Backup da versão 1 ainda restaura.
- [ ] Ao mesmo tempo: bolsa e venda disputando a última peça, só uma passa; dois fechamentos da mesma peça, só um passa.

Em `tests/prova.mjs`, um estrago novo para reenvio e um para `em_condicional`. Em `scripts/local.mjs`, uma bolsa em dia e uma atrasada.

## Colocar em uso

1. Baixar um backup e aplicar a migração, antes de publicar o app.
2. Para `MACCUR-BRA-G` e `TOPCOM-PRE-G`, confirmar com a loja: cliente, telefone, quantidade, data de saída e prazo.
3. Conferir, em cada uma, se o saldo do sistema ainda inclui a peça emprestada:
   - **Inclui:** abrir a bolsa.
   - **Não inclui:** o dono faz um ajuste que some a peça e, em seguida, abre a bolsa.
4. Conferir se o disponível é igual ao que está na loja e se cada peça aparece em uma bolsa.

## Fora desta versão

Editar ou prorrogar bolsa aberta, juntar peças a ela, cadastro de clientes, aviso por WhatsApp e reserva sem saída da loja.

## Pronto quando

- [x] As 3 decisões estão confirmadas.
- [ ] Os testes acima e os atuais passam.
- [ ] As telas funcionam no celular e no computador, para dono, vendedor e leitor.
- [ ] As 2 peças da issue estão em bolsas.
