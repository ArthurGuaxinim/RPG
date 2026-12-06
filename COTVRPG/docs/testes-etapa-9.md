# Testes da Etapa 9

## Ambiente

Testes executados em banco SQLite temporário separado do banco real.

## Aprovados

| Verificação | Resultado |
|---|---|
| Build backend | `dotnet build COTVRPG.Api\COTVRPG.Api.csproj --no-restore`: aprovado, sem erros ou avisos. |
| Build frontend | `npm.cmd --prefix COTVRPG.Web run build`: aprovado. |
| Migration | Migration `20261125185036_Stage9CharacterSheets` gerada e aplicada em banco temporário. |
| Templates iniciais | API retornou dois templates: Fantasia básica e Ficha personalizada. |
| Criação pela UI | Personagem Aria Storm criado com modelo Fantasia básica. |
| Atributos da ficha | Força alterada para 12 e Destreza para 16 pela UI. |
| Recurso atual/máximo | Pontos de vida ficaram persistidos como 12/14. |
| Recuperação após reload | Nome, descrição, atributos e recurso reapareceram na ficha. |
| Integração no overview | Personagem apareceu na seção da campanha. |
| Integração na mesa | Aba Personagens listou o personagem criado. |
| Persistência após reinício | API recuperou 1 personagem, 2 templates e os dados após reiniciar o backend isolado. |
| Permissão de não membro | GET da lista de personagens retornou 403 para usuário criado fora da campanha. |

## Pendentes de validação manual

- Criar personagem como jogador membro.
- Editar personagem pelo proprietário e pelo mestre.
- Excluir personagem.
- Outro membro tentar editar ficha que não lhe pertence.
- Recurso atual maior que máximo.
- Retrato inválido ou URL externa não autorizada.
- Responsividade da ficha em telas estreitas.
- Persistência de ficha personalizada sem template.
- Atualização visual após mudança de modelo.
- Reconciliação de dados antigos ao trocar templates.
- Regressão de chat, presença, mesa, mapa e agenda.
- Regressão do launcher.

## Limitações

- Não existe construtor visual de templates.
- Não há upload próprio de retrato; usa URL persistida.
- Não há cálculo automático de modificadores, perícias ou recursos.
- Não há sincronização SignalR desta ficha.
- Dados são JSON não tipados além da validação básica do endpoint.
